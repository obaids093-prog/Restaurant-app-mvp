const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { z } = require('zod');
const PaymentTransaction = require('../models/PaymentTransaction');
const Order = require('../models/Order');
const {
  normalizePkMobile,
  validateCnicLast6,
  verifyJazzCashSecureHash,
  verifyEasyPaisaCallback,
  initiateJazzCashSandbox,
  initiateEasyPaisaSandbox,
  resolveSandboxDecision,
} = require('../services/paymentGatewayService');

// In-memory transaction registry for offline/test resilience
const memoryTransactions = new Map();

const AVAILABLE_PAYMENT_METHODS = [
  {
    id: 'jazzcash',
    name: 'JazzCash Mobile Account',
    type: 'wallet_sandbox',
    sandbox: true,
    icon: 'phone-portrait-outline',
    color: '#D32F2F',
    accent: '#FFEBEE',
    perk: 'JazzCash Sandbox API (MWallet v2.0 + MPIN)',
    fee: 0,
    description: 'Pay instantly via JazzCash mobile wallet & CNIC verification (Sandbox)',
    fields: ['mobileNumber', 'cnicLast6'],
  },
  {
    id: 'easypaisa',
    name: 'EasyPaisa Mobile Account',
    type: 'wallet_sandbox',
    sandbox: true,
    icon: 'wallet-outline',
    color: '#00A859',
    accent: '#E8F5E9',
    perk: 'EasyPaisa Sandbox API (REST v4 MA)',
    fee: 0,
    description: 'Pay securely via EasyPaisa mobile account prompt (Sandbox)',
    fields: ['mobileNumber'],
  },
  {
    id: 'pay_at_table',
    name: 'Pay at Table (Dine-in)',
    type: 'offline',
    sandbox: false,
    icon: 'restaurant-outline',
    color: '#D4AF37',
    accent: '#FFF9C4',
    perk: 'Cash or Card with Waiter POS',
    fee: 0,
    description: 'Settle folio directly with server at dining table',
    fields: [],
  },
  {
    id: 'cash',
    name: 'Cash on Counter / Delivery',
    type: 'offline',
    sandbox: false,
    icon: 'cube-outline',
    color: '#546E7A',
    accent: '#ECEFF1',
    perk: 'Physical settlement at register or takeaway counter',
    fee: 0,
    description: 'Pay cash directly upon fulfillment',
    fields: [],
  },
];

const initiateBodySchema = z
  .object({
    amount: z.coerce.number().positive('A valid payment amount greater than zero is required.').max(10000000),
    method: z.string().trim().min(1, 'Payment method is required.'),
    orderId: z.string().trim().max(100).optional(),
    mobileNumber: z.string().trim().max(30).optional(),
    cnicLast6: z.string().trim().max(10).optional(),
    email: z.string().trim().max(120).optional(),
  })
  .strict();

const sandboxConfirmSchema = z
  .object({
    transactionRef: z.string().trim().min(4, 'Transaction reference is required.').max(120),
    action: z.enum(['approve', 'fail']).optional().default('approve'),
    mpin: z.string().trim().max(6).optional(),
    reason: z.string().trim().max(200).optional(),
  })
  .strict();

const isDbConnected = () => mongoose.connection && mongoose.connection.readyState === 1;

/**
 * Helper to look up a PaymentTransaction from DB or in-memory store.
 */
async function findTransactionByRef(transactionRef) {
  if (!transactionRef) return null;
  if (isDbConnected()) {
    try {
      const dbDoc = await PaymentTransaction.findOne({ transactionRef });
      if (dbDoc) return dbDoc;
    } catch {
      // fallback to memory store
    }
  }
  return memoryTransactions.get(transactionRef) || null;
}

/**
 * Persists a newly created transaction to memory and DB (if connected).
 */
async function saveNewTransaction(transactionData) {
  memoryTransactions.set(transactionData.transactionRef, { ...transactionData });
  if (isDbConnected()) {
    try {
      await PaymentTransaction.create(transactionData);
    } catch (dbErr) {
      console.warn('DB write for PaymentTransaction failed, using in-memory store:', dbErr.message);
    }
  }
}

/**
 * Updates an existing transaction in both memory and DB.
 */
async function updateTransactionStatus(transactionRef, updates) {
  const existing = memoryTransactions.get(transactionRef);
  if (existing) {
    memoryTransactions.set(transactionRef, { ...existing, ...updates });
  }
  if (isDbConnected()) {
    try {
      return await PaymentTransaction.findOneAndUpdate(
        { transactionRef },
        { $set: updates },
        { new: true }
      );
    } catch (dbErr) {
      console.warn('DB update for PaymentTransaction failed:', dbErr.message);
    }
  }
  return memoryTransactions.get(transactionRef) || null;
}

/**
 * Links a verified PaymentTransaction to a newly created Order.
 */
async function markTransactionOrderLinked(transactionRef, orderId) {
  return updateTransactionStatus(transactionRef, { orderId });
}

// @desc    Get supported payment methods
// @route   GET /api/payments/methods
// @access  Public
const getPaymentMethods = async (req, res) => {
  res.status(200).json({
    currency: 'PKR',
    sandboxEnabled: true,
    methods: AVAILABLE_PAYMENT_METHODS,
  });
};

// @desc    Initiate payment session (Offline or JazzCash/EasyPaisa Sandbox)
// @route   POST /api/payments/initiate
// @access  Public / Optional Auth
const initiatePayment = async (req, res) => {
  try {
    const parsed = initiateBodySchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        success: false,
        message: firstIssue?.message || 'A valid payment amount greater than zero is required.',
      });
    }

    const { amount, method, orderId, mobileNumber, cnicLast6, email } = parsed.data;
    const numericAmount = Math.round(Number(amount) * 100) / 100;

    if (!AVAILABLE_PAYMENT_METHODS.some((m) => m.id === method)) {
      return res.status(400).json({
        success: false,
        message:
          'Invalid payment method. Supported methods are JazzCash, EasyPaisa, Cash, and Pay-at-Table.',
      });
    }

    // ── Digital Wallet Sandbox Flows (JazzCash / EasyPaisa) ──
    if (method === 'jazzcash' || method === 'easypaisa') {
      const phoneCheck = normalizePkMobile(mobileNumber);
      if (!phoneCheck.valid) {
        return res.status(400).json({
          success: false,
          message: 'Please provide a valid 11-digit Pakistani mobile number (03XX-XXXXXXX).',
        });
      }

      let validCnic = '';
      if (method === 'jazzcash') {
        validCnic = validateCnicLast6(cnicLast6);
        if (!validCnic) {
          return res.status(400).json({
            success: false,
            message: 'JazzCash Sandbox requires the last 6 digits of your CNIC.',
          });
        }
      }

      const prefix = method === 'jazzcash' ? 'JC' : 'EP';
      const transactionRef = `${prefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const gatewayResult =
        method === 'jazzcash'
          ? await initiateJazzCashSandbox({
              amount: numericAmount,
              mobileNumber: phoneCheck.mobile,
              cnicLast6: validCnic,
              transactionRef,
            })
          : await initiateEasyPaisaSandbox({
              amount: numericAmount,
              mobileNumber: phoneCheck.mobile,
              email: email || req.user?.email,
              transactionRef,
            });

      const transactionData = {
        userId: req.user?._id || req.user?.id || null,
        orderId: orderId && mongoose.isValidObjectId(orderId) ? orderId : null,
        amount: numericAmount,
        currency: 'PKR',
        method,
        gateway: gatewayResult.gateway,
        status: gatewayResult.status,
        transactionRef,
        gatewayTxnId: gatewayResult.gatewayTxnId,
        responseCode: gatewayResult.responseCode,
        responseMessage: gatewayResult.responseMessage,
        mobileNumber: phoneCheck.masked,
        sandboxMode: gatewayResult.sandboxMode,
        paidAt: gatewayResult.status === 'Success' ? new Date() : null,
        metadata: {
          remote: gatewayResult.remote,
          secureHash: gatewayResult.secureHash,
          payloadPreview: gatewayResult.gatewayPayloadPreview,
        },
      };

      await saveNewTransaction(transactionData);

      if (gatewayResult.status === 'Failed') {
        return res.status(402).json({
          success: false,
          status: 'Failed',
          transactionRef,
          gateway: gatewayResult.gateway,
          gatewayTxnId: gatewayResult.gatewayTxnId,
          responseCode: gatewayResult.responseCode,
          message: gatewayResult.responseMessage,
          sandbox: true,
        });
      }

      return res.status(200).json({
        success: true,
        status: gatewayResult.status,
        transactionRef,
        gateway: gatewayResult.gateway,
        gatewayTxnId: gatewayResult.gatewayTxnId,
        method,
        amount: numericAmount,
        currency: 'PKR',
        maskedMobile: phoneCheck.masked,
        requiresMpin: gatewayResult.requiresMpin,
        requiresOtp: gatewayResult.requiresMpin,
        responseCode: gatewayResult.responseCode,
        message: gatewayResult.responseMessage,
        sandbox: true,
        gatewayPayloadPreview: gatewayResult.gatewayPayloadPreview,
      });
    }

    // ── Offline In-Person Flows (Cash / Pay-at-Table) ────────
    const txnPrefix = method === 'cash' ? 'CASH' : 'TABLE';
    const transactionRef = `${txnPrefix}_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const transactionData = {
      userId: req.user?._id || req.user?.id || null,
      orderId: orderId && mongoose.isValidObjectId(orderId) ? orderId : null,
      amount: numericAmount,
      currency: 'PKR',
      method,
      gateway: 'offline',
      status: 'Pending',
      transactionRef,
      gatewayTxnId: '',
      responseCode: 'OFFLINE',
      responseMessage: 'Payment preference saved for in-person settlement.',
      mobileNumber: '',
      sandboxMode: false,
      paidAt: null,
    };

    await saveNewTransaction(transactionData);

    if (orderId && isDbConnected() && mongoose.isValidObjectId(orderId)) {
      try {
        await Order.findByIdAndUpdate(orderId, {
          paymentMethod: method,
          paymentStatus: 'Pending',
          paymentRef: transactionRef,
        });
      } catch {
        // silent fallback
      }
    }

    return res.status(200).json({
      success: true,
      status: 'Pending',
      transactionRef,
      method,
      amount: numericAmount,
      currency: 'PKR',
      requiresMpin: false,
      requiresOtp: false,
      sandbox: false,
      message: 'Payment preference saved successfully. Settlement will occur in-person.',
    });
  } catch (error) {
    console.error('Error initiating payment:', error);
    return res.status(500).json({
      success: false,
      message: 'Payment initiation error. Please try again.',
    });
  }
};

// @desc    Confirm or decline a pending JazzCash / EasyPaisa Sandbox wallet challenge
// @route   POST /api/payments/sandbox/confirm
// @access  Public / Owner-bound if initiated with JWT
const confirmSandboxPayment = async (req, res) => {
  try {
    const parsed = sandboxConfirmSchema.safeParse(req.body || {});
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      return res.status(400).json({
        success: false,
        message: firstIssue?.message || 'Invalid sandbox confirmation request.',
      });
    }

    const { transactionRef, action, mpin, reason } = parsed.data;
    const txn = await findTransactionByRef(transactionRef);

    if (!txn) {
      return res.status(404).json({
        success: false,
        message: 'Sandbox payment transaction not found.',
      });
    }

    // Owner check when transaction was created by an authenticated user
    if (txn.userId) {
      if (!req.user) {
        return res.status(401).json({
          success: false,
          message: 'Authentication required to confirm this payment.',
        });
      }
      if (String(txn.userId) !== String(req.user._id)) {
        return res.status(403).json({
          success: false,
          message: 'Not authorized to confirm this payment transaction.',
        });
      }
    }

    if (txn.method !== 'jazzcash' && txn.method !== 'easypaisa') {
      return res.status(400).json({
        success: false,
        message: 'Only JazzCash and EasyPaisa sandbox transactions can be confirmed here.',
      });
    }

    if (txn.status !== 'Pending') {
      return res.status(400).json({
        success: false,
        message: `Transaction is already finalized with status '${txn.status}'.`,
      });
    }

    if (action === 'approve' && (!mpin || !/^\d{4}$/.test(mpin))) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid 4-digit Sandbox MPIN / PIN to authorize payment.',
      });
    }

    const decision = resolveSandboxDecision({
      method: txn.method,
      action,
      mpin,
      reason,
    });

    await updateTransactionStatus(transactionRef, {
      status: decision.status,
      responseCode: decision.responseCode,
      responseMessage: decision.responseMessage,
      paidAt: decision.paidAt,
    });

    if (txn.orderId && decision.status === 'Success' && isDbConnected()) {
      try {
        await Order.findByIdAndUpdate(txn.orderId, {
          paymentStatus: 'Paid',
          paymentRef: transactionRef,
          paidAt: decision.paidAt,
        });
      } catch {
        // silent fallback
      }
    }

    if (decision.status === 'Failed') {
      return res.status(402).json({
        success: false,
        status: 'Failed',
        transactionRef,
        gateway: txn.gateway,
        gatewayTxnId: txn.gatewayTxnId,
        method: txn.method,
        responseCode: decision.responseCode,
        message: decision.responseMessage,
        sandbox: true,
      });
    }

    return res.status(200).json({
      success: true,
      status: 'Success',
      transactionRef,
      gateway: txn.gateway,
      gatewayTxnId: txn.gatewayTxnId,
      method: txn.method,
      amount: txn.amount,
      currency: txn.currency || 'PKR',
      responseCode: decision.responseCode,
      paidAt: decision.paidAt,
      message: decision.responseMessage,
      sandbox: true,
    });
  } catch (error) {
    console.error('Error confirming sandbox payment:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to confirm sandbox transaction.',
    });
  }
};

// @desc    JazzCash IPN / Return Callback webhook
// @route   POST /api/payments/jazzcash/callback
// @access  Gateway Webhook (HMAC-SHA256 verified)
const handleJazzCashCallback = async (req, res) => {
  try {
    const body = req.body || {};
    if (!verifyJazzCashSecureHash(body)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid JazzCash pp_SecureHash signature.',
      });
    }

    const transactionRef = body.ppmpf_1 || body.pp_BillReference;
    const txn = await findTransactionByRef(transactionRef);
    if (!txn || txn.method !== 'jazzcash') {
      return res.status(404).json({
        success: false,
        message: 'JazzCash transaction reference not found.',
      });
    }

    const isSuccess = String(body.pp_ResponseCode) === '000';
    const nextStatus = isSuccess ? 'Success' : 'Failed';
    const paidAt = isSuccess ? new Date() : null;

    await updateTransactionStatus(transactionRef, {
      status: nextStatus,
      gatewayTxnId: body.pp_TxnRefNo || txn.gatewayTxnId,
      responseCode: String(body.pp_ResponseCode || ''),
      responseMessage: body.pp_ResponseMessage || (isSuccess ? 'Approved' : 'Declined'),
      paidAt,
    });

    if (txn.orderId && isSuccess && isDbConnected()) {
      await Order.findByIdAndUpdate(txn.orderId, {
        paymentStatus: 'Paid',
        paymentRef: transactionRef,
        paidAt,
      });
    }

    return res.status(200).json({
      success: isSuccess,
      status: nextStatus,
      transactionRef,
      responseCode: String(body.pp_ResponseCode),
      message: body.pp_ResponseMessage || 'JazzCash callback processed.',
    });
  } catch (error) {
    console.error('JazzCash callback error:', error);
    return res.status(500).json({ success: false, message: 'Callback processing error.' });
  }
};

// @desc    EasyPaisa IPN Callback webhook
// @route   POST /api/payments/easypaisa/callback
// @access  Gateway Webhook (StoreId & Hash verified)
const handleEasyPaisaCallback = async (req, res) => {
  try {
    const body = req.body || {};
    if (!verifyEasyPaisaCallback(body)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid EasyPaisa callback signature or storeId.',
      });
    }

    const transactionRef = body.orderId;
    const txn = await findTransactionByRef(transactionRef);
    if (!txn || txn.method !== 'easypaisa') {
      return res.status(404).json({
        success: false,
        message: 'EasyPaisa transaction reference not found.',
      });
    }

    const isSuccess = String(body.responseCode) === '0000';
    const nextStatus = isSuccess ? 'Success' : 'Failed';
    const paidAt = isSuccess ? new Date() : null;

    await updateTransactionStatus(transactionRef, {
      status: nextStatus,
      gatewayTxnId: body.transactionId || txn.gatewayTxnId,
      responseCode: String(body.responseCode || ''),
      responseMessage: body.responseDesc || (isSuccess ? 'Approved' : 'Declined'),
      paidAt,
    });

    if (txn.orderId && isSuccess && isDbConnected()) {
      await Order.findByIdAndUpdate(txn.orderId, {
        paymentStatus: 'Paid',
        paymentRef: transactionRef,
        paidAt,
      });
    }

    return res.status(200).json({
      success: isSuccess,
      status: nextStatus,
      transactionRef,
      responseCode: String(body.responseCode),
      message: body.responseDesc || 'EasyPaisa callback processed.',
    });
  } catch (error) {
    console.error('EasyPaisa callback error:', error);
    return res.status(500).json({ success: false, message: 'Callback processing error.' });
  }
};

// @desc    Check status of a payment transaction
// @route   GET /api/payments/status/:transactionRef
// @access  Public / Owner-bound if JWT attached
const getPaymentStatus = async (req, res) => {
  try {
    const { transactionRef } = req.params;
    const txn = await findTransactionByRef(transactionRef);
    if (!txn) {
      return res.status(404).json({
        success: false,
        message: 'Payment transaction not found.',
      });
    }

    if (txn.userId && (!req.user || String(txn.userId) !== String(req.user._id))) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to view this transaction.',
      });
    }

    return res.status(200).json({
      success: true,
      transactionRef: txn.transactionRef,
      method: txn.method,
      gateway: txn.gateway,
      gatewayTxnId: txn.gatewayTxnId,
      status: txn.status,
      amount: txn.amount,
      currency: txn.currency || 'PKR',
      responseCode: txn.responseCode,
      message: txn.responseMessage,
      paidAt: txn.paidAt || null,
      sandbox: Boolean(txn.sandboxMode),
    });
  } catch (error) {
    console.error('Payment status error:', error);
    return res.status(500).json({ success: false, message: 'Unable to fetch payment status.' });
  }
};

module.exports = {
  getPaymentMethods,
  initiatePayment,
  confirmSandboxPayment,
  handleJazzCashCallback,
  handleEasyPaisaCallback,
  getPaymentStatus,
  findTransactionByRef,
  markTransactionOrderLinked,
  AVAILABLE_PAYMENT_METHODS,
  _memoryTransactions: memoryTransactions,
};
