const crypto = require('node:crypto');

const DEFAULT_JAZZCASH_SANDBOX_URL =
  'https://sandbox.jazzcash.com.pk/ApplicationAPI/API/2.0/Purchase/DoMWalletTransaction';
const DEFAULT_EASYPAISA_SANDBOX_URL =
  'https://easypaystg.easypaisa.com.pk/easypay-service/rest/v4/initiate-ma-transaction';

const SANDBOX_TEST_SALT = 'AURA_SANDBOX_JAZZCASH_SALT';
const SANDBOX_TEST_EP_HASH_KEY = 'AURA_EP_16BYTEKY';

/**
 * Normalizes Pakistani mobile numbers into 11-digit 03XXXXXXXXX format.
 */
function normalizePkMobile(raw) {
  if (!raw || typeof raw !== 'string') {
    return { valid: false, mobile: '', masked: '' };
  }
  let digits = raw.replace(/[\s\-()]/g, '');
  if (digits.startsWith('+92')) {
    digits = '0' + digits.slice(3);
  } else if (digits.startsWith('92') && digits.length === 12) {
    digits = '0' + digits.slice(2);
  } else if (digits.startsWith('3') && digits.length === 10) {
    digits = '0' + digits;
  }

  if (!/^03\d{9}$/.test(digits)) {
    return { valid: false, mobile: '', masked: '' };
  }

  const masked = `${digits.slice(0, 4)}***${digits.slice(-4)}`;
  return { valid: true, mobile: digits, masked };
}

/**
 * Validates last 6 digits of Pakistani CNIC required by JazzCash MWallet v2.0.
 */
function validateCnicLast6(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  return /^\d{6}$/.test(digits) ? digits : null;
}

/**
 * Formats a Date in Pakistan Standard Time (UTC+5) as YYYYMMDDHHmmss.
 */
function formatPktDateTime(date = new Date()) {
  const pktMs = date.getTime() + 5 * 60 * 60 * 1000;
  const d = new Date(pktMs);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    String(d.getUTCFullYear()) +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds())
  );
}

/**
 * Computes JazzCash HMAC-SHA256 pp_SecureHash per official specification:
 * Sort non-empty pp_* keys alphabetically (excluding pp_SecureHash),
 * join values with '&', prepend integritySalt + '&', then HMAC-SHA256 uppercase hex.
 */
function computeJazzCashSecureHash(params, integritySalt) {
  const salt = integritySalt || process.env.JAZZCASH_INTEGRITY_SALT || SANDBOX_TEST_SALT;
  const sortedKeys = Object.keys(params || {})
    .filter(
      (k) =>
        k.startsWith('pp_') &&
        k !== 'pp_SecureHash' &&
        params[k] !== undefined &&
        params[k] !== null &&
        String(params[k]) !== ''
    )
    .sort();

  const message = [salt, ...sortedKeys.map((k) => String(params[k]))].join('&');
  return crypto.createHmac('sha256', salt).update(message).digest('hex').toUpperCase();
}

/**
 * Constant-time verification of JazzCash pp_SecureHash.
 */
function verifyJazzCashSecureHash(params, integritySalt) {
  const received = String(params?.pp_SecureHash || '').trim().toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(received)) {
    return false;
  }
  const expected = computeJazzCashSecureHash(params, integritySalt);
  const recBuf = Buffer.from(received, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (recBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(recBuf, expBuf);
}

/**
 * Computes EasyPaisa AES-128-ECB / HMAC merchantHashedReq signature.
 */
function computeEasyPaisaHash(payloadObj, hashKey) {
  const keyStr = hashKey || process.env.EASYPAISA_HASH_KEY || SANDBOX_TEST_EP_HASH_KEY;
  const serialized = Object.keys(payloadObj)
    .sort()
    .map((k) => `${k}=${payloadObj[k]}`)
    .join('&');

  if (Buffer.byteLength(keyStr, 'utf8') === 16) {
    const cipher = crypto.createCipheriv('aes-128-ecb', Buffer.from(keyStr, 'utf8'), null);
    cipher.setAutoPadding(true);
    let encrypted = cipher.update(serialized, 'utf8', 'base64');
    encrypted += cipher.final('base64');
    return encrypted;
  }

  return crypto.createHmac('sha256', keyStr).update(serialized).digest('hex').toUpperCase();
}

/**
 * Verifies EasyPaisa IPN callback storeId + signature (constant-time).
 */
function verifyEasyPaisaCallback(body) {
  const configuredStoreId = process.env.EASYPAISA_STORE_ID || '12345';
  if (!body || String(body.storeId || '') !== String(configuredStoreId)) {
    return false;
  }
  const receivedHash = String(body.merchantHashedReq || '').trim();
  if (!receivedHash) return false;

  const { merchantHashedReq: _ignored, ...rest } = body;
  const expectedHash = computeEasyPaisaHash(rest);
  const recBuf = Buffer.from(receivedHash, 'utf8');
  const expBuf = Buffer.from(expectedHash, 'utf8');
  if (recBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(recBuf, expBuf);
}

/**
 * Initiates a JazzCash Sandbox MWallet transaction (Remote HTTP or Zero-Config Local Sandbox).
 */
async function initiateJazzCashSandbox({
  amount,
  mobileNumber,
  cnicLast6,
  transactionRef,
  description = 'AURA Restaurant Order',
}) {
  const now = new Date();
  const expiry = new Date(now.getTime() + 60 * 60 * 1000);
  const txnDateTime = formatPktDateTime(now);
  const ppTxnRefNo = `T${txnDateTime}${crypto.randomBytes(2).toString('hex').toUpperCase()}`.slice(0, 20);
  const merchantId = process.env.JAZZCASH_MERCHANT_ID || 'MC_SANDBOX_AURA';
  const password = process.env.JAZZCASH_PASSWORD || 'SANDBOX_PASS';
  const salt = process.env.JAZZCASH_INTEGRITY_SALT || SANDBOX_TEST_SALT;

  const payload = {
    pp_Version: '2.0',
    pp_TxnType: 'MWALLET',
    pp_Language: 'EN',
    pp_MerchantID: merchantId,
    pp_SubMerchantID: '',
    pp_Password: password,
    pp_BankID: '',
    pp_ProductID: '',
    pp_TxnRefNo: ppTxnRefNo,
    pp_Amount: String(Math.round(Number(amount) * 100)),
    pp_TxnCurrency: 'PKR',
    pp_TxnDateTime: txnDateTime,
    pp_BillReference: transactionRef,
    pp_Description: description.slice(0, 100),
    pp_TxnExpiryDateTime: formatPktDateTime(expiry),
    pp_MobileNumber: mobileNumber,
    pp_CNIC: cnicLast6,
    ppmpf_1: transactionRef,
  };

  payload.pp_SecureHash = computeJazzCashSecureHash(payload, salt);

  const useRemote =
    process.env.JAZZCASH_SANDBOX_REMOTE === 'true' &&
    Boolean(process.env.JAZZCASH_MERCHANT_ID && process.env.JAZZCASH_PASSWORD && process.env.JAZZCASH_INTEGRITY_SALT) &&
    !String(process.env.JAZZCASH_MERCHANT_ID).includes('SANDBOX') &&
    !String(process.env.JAZZCASH_PASSWORD).includes('placeholder');

  if (useRemote) {
    const endpoint = process.env.JAZZCASH_SANDBOX_URL || DEFAULT_JAZZCASH_SANDBOX_URL;
    const controller =
      typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
      });
      const contentType = resp.headers?.get?.('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        const data = await resp.json();
        const code = String(data?.pp_ResponseCode || '999');
        const msg = String(data?.pp_ResponseMessage || '');
        const isMerchantAuthError =
          /auth|merchant|credential|salt|hash|permission/i.test(msg) && code !== '000';
        if (!isMerchantAuthError) {
          const status = code === '000' ? 'Success' : code === '124' || code === '157' ? 'Pending' : 'Failed';
          return {
            gateway: 'jazzcash_sandbox',
            remote: true,
            sandboxMode: true,
            gatewayTxnId: data?.pp_TxnRefNo || ppTxnRefNo,
            status,
            requiresMpin: status === 'Pending',
            responseCode: code,
            responseMessage: msg || 'JazzCash sandbox response received',
            secureHash: payload.pp_SecureHash,
            gatewayPayloadPreview: {
              pp_Version: payload.pp_Version,
              pp_TxnType: payload.pp_TxnType,
              pp_MerchantID: payload.pp_MerchantID,
              pp_TxnRefNo: payload.pp_TxnRefNo,
              pp_Amount: payload.pp_Amount,
              pp_TxnCurrency: payload.pp_TxnCurrency,
              pp_TxnDateTime: payload.pp_TxnDateTime,
              pp_SecureHash: payload.pp_SecureHash,
            },
          };
        }
      }
      console.warn('[JazzCash Sandbox] Remote staging auth/response rejected, using local sandbox engine.');
    } catch (remoteErr) {
      console.warn('[JazzCash Sandbox] Remote call failed, falling back to local sandbox:', remoteErr.message);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Deterministic sandbox decline number for QA testing
  if (mobileNumber === '03000000000') {
    return {
      gateway: 'jazzcash_sandbox',
      remote: false,
      sandboxMode: true,
      gatewayTxnId: ppTxnRefNo,
      status: 'Failed',
      requiresMpin: false,
      responseCode: '101',
      responseMessage: 'Insufficient balance in JazzCash Sandbox account (03000000000 test number).',
      secureHash: payload.pp_SecureHash,
      gatewayPayloadPreview: {
        pp_Version: payload.pp_Version,
        pp_TxnType: payload.pp_TxnType,
        pp_MerchantID: payload.pp_MerchantID,
        pp_TxnRefNo: payload.pp_TxnRefNo,
        pp_Amount: payload.pp_Amount,
        pp_TxnCurrency: payload.pp_TxnCurrency,
        pp_TxnDateTime: payload.pp_TxnDateTime,
        pp_SecureHash: payload.pp_SecureHash,
      },
    };
  }

  return {
    gateway: 'jazzcash_sandbox',
    remote: false,
    sandboxMode: true,
    gatewayTxnId: ppTxnRefNo,
    status: 'Pending',
    requiresMpin: true,
    responseCode: '124',
    responseMessage: 'JazzCash Sandbox MPIN prompt dispatched. Enter 4-digit MPIN to authorize.',
    secureHash: payload.pp_SecureHash,
    gatewayPayloadPreview: {
      pp_Version: payload.pp_Version,
      pp_TxnType: payload.pp_TxnType,
      pp_MerchantID: payload.pp_MerchantID,
      pp_TxnRefNo: payload.pp_TxnRefNo,
      pp_Amount: payload.pp_Amount,
      pp_TxnCurrency: payload.pp_TxnCurrency,
      pp_TxnDateTime: payload.pp_TxnDateTime,
      pp_SecureHash: payload.pp_SecureHash,
    },
  };
}

/**
 * Initiates an EasyPaisa Sandbox Mobile Account (MA) transaction (Remote HTTP or Local Sandbox).
 */
async function initiateEasyPaisaSandbox({
  amount,
  mobileNumber,
  email = 'guest@aurahospitality.pk',
  transactionRef,
}) {
  const storeId = process.env.EASYPAISA_STORE_ID || '12345';
  const epTxnId = `EP${Date.now()}${crypto.randomBytes(2).toString('hex').toUpperCase()}`.slice(0, 20);

  const basePayload = {
    orderId: transactionRef,
    storeId,
    transactionAmount: Number(amount).toFixed(2),
    transactionType: 'MA',
    mobileAccountNo: mobileNumber,
    emailAddress: email || 'guest@aurahospitality.pk',
  };

  const merchantHashedReq = computeEasyPaisaHash(basePayload);
  const payload = { ...basePayload, merchantHashedReq };

  const useRemote =
    process.env.EASYPAISA_SANDBOX_REMOTE === 'true' &&
    Boolean(process.env.EASYPAISA_STORE_ID && process.env.EASYPAISA_USERNAME && process.env.EASYPAISA_PASSWORD) &&
    !String(process.env.EASYPAISA_USERNAME).includes('placeholder');

  if (useRemote) {
    const endpoint = process.env.EASYPAISA_SANDBOX_URL || DEFAULT_EASYPAISA_SANDBOX_URL;
    const creds = Buffer.from(
      `${process.env.EASYPAISA_USERNAME}:${process.env.EASYPAISA_PASSWORD}`,
      'utf8'
    ).toString('base64');

    const controller =
      typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Credentials: creds,
        },
        body: JSON.stringify(payload),
        ...(controller ? { signal: controller.signal } : {}),
      });
      const contentType = resp.headers?.get?.('content-type') || '';
      if (resp.ok && contentType.includes('application/json')) {
        const data = await resp.json();
        const code = String(data?.responseCode || '0001');
        const msg = String(data?.responseDesc || '');
        const isMerchantAuthError =
          /auth|credential|unauthorized|store/i.test(msg) && code !== '0000';
        if (!isMerchantAuthError) {
          const status = code === '0000' ? 'Success' : code === '0002' ? 'Pending' : 'Failed';
          return {
            gateway: 'easypaisa_sandbox',
            remote: true,
            sandboxMode: true,
            gatewayTxnId: data?.transactionId || epTxnId,
            status,
            requiresMpin: status === 'Pending',
            responseCode: code,
            responseMessage: msg || 'EasyPaisa sandbox response received',
            secureHash: merchantHashedReq,
            gatewayPayloadPreview: {
              orderId: basePayload.orderId,
              storeId: basePayload.storeId,
              transactionAmount: basePayload.transactionAmount,
              transactionType: basePayload.transactionType,
              merchantHashedReq,
            },
          };
        }
      }
      console.warn('[EasyPaisa Sandbox] Remote staging auth/response rejected, using local sandbox engine.');
    } catch (remoteErr) {
      console.warn('[EasyPaisa Sandbox] Remote call failed, falling back to local sandbox:', remoteErr.message);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  // Deterministic sandbox decline number for QA testing
  if (mobileNumber === '03450000000') {
    return {
      gateway: 'easypaisa_sandbox',
      remote: false,
      sandboxMode: true,
      gatewayTxnId: epTxnId,
      status: 'Failed',
      requiresMpin: false,
      responseCode: '0001',
      responseMessage: 'EasyPaisa Sandbox account limit exceeded (03450000000 test number).',
      secureHash: merchantHashedReq,
      gatewayPayloadPreview: {
        orderId: basePayload.orderId,
        storeId: basePayload.storeId,
        transactionAmount: basePayload.transactionAmount,
        transactionType: basePayload.transactionType,
        merchantHashedReq,
      },
    };
  }

  return {
    gateway: 'easypaisa_sandbox',
    remote: false,
    sandboxMode: true,
    gatewayTxnId: epTxnId,
    status: 'Pending',
    requiresMpin: true,
    responseCode: '0002',
    responseMessage: 'EasyPaisa Sandbox approval prompt dispatched. Enter 4-digit PIN to complete.',
    secureHash: merchantHashedReq,
    gatewayPayloadPreview: {
      orderId: basePayload.orderId,
      storeId: basePayload.storeId,
      transactionAmount: basePayload.transactionAmount,
      transactionType: basePayload.transactionType,
      merchantHashedReq,
    },
  };
}

/**
 * Evaluates a Sandbox MPIN / approval decision for a pending wallet transaction.
 */
function resolveSandboxDecision({ method, action, mpin, reason }) {
  const isJazz = method === 'jazzcash';

  if (action === 'fail' || mpin === '0000') {
    return {
      status: 'Failed',
      responseCode: isJazz ? '110' : '0014',
      responseMessage:
        reason ||
        (mpin === '0000'
          ? 'Incorrect Sandbox MPIN / PIN entered (0000 test decline).'
          : 'Transaction declined by user in Sandbox wallet.'),
      paidAt: null,
    };
  }

  return {
    status: 'Success',
    responseCode: isJazz ? '000' : '0000',
    responseMessage: isJazz
      ? 'Thank you for using JazzCash Sandbox. Payment successful.'
      : 'EasyPaisa Sandbox Mobile Account transaction approved.',
    paidAt: new Date(),
  };
}

module.exports = {
  normalizePkMobile,
  validateCnicLast6,
  formatPktDateTime,
  computeJazzCashSecureHash,
  verifyJazzCashSecureHash,
  computeEasyPaisaHash,
  verifyEasyPaisaCallback,
  initiateJazzCashSandbox,
  initiateEasyPaisaSandbox,
  resolveSandboxDecision,
};
