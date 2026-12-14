const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config();

jest.setTimeout(60000);

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test_jwt_secret_key_aura_2026';

const app = require('../server');
const paymentRoutes = require('../routes/paymentRoutes');
const { AVAILABLE_PAYMENT_METHODS } = require('../controllers/paymentController');
const {
  computeJazzCashSecureHash,
  computeEasyPaisaHash,
} = require('../services/paymentGatewayService');
const User = require('../models/User');
const MenuItem = require('../models/MenuItem');
const Order = require('../models/Order');
const PaymentTransaction = require('../models/PaymentTransaction');

const unitApp = express();
unitApp.use(express.json());
unitApp.use('/api/payments', paymentRoutes);

describe('Payment Methods Configuration', () => {
  it('exposes jazzcash, easypaisa (sandbox), pay_at_table, and cash', () => {
    const ids = AVAILABLE_PAYMENT_METHODS.map((m) => m.id);
    expect(ids).toEqual(['jazzcash', 'easypaisa', 'pay_at_table', 'cash']);
    expect(ids).not.toContain('card_online');
  });
});

describe('GET /api/payments/methods', () => {
  it('returns currency PKR, sandboxEnabled true, and all 4 supported methods', async () => {
    const res = await request(unitApp).get('/api/payments/methods');
    expect(res.status).toBe(200);
    expect(res.body.currency).toBe('PKR');
    expect(res.body.sandboxEnabled).toBe(true);
    expect(Array.isArray(res.body.methods)).toBe(true);

    const methodIds = res.body.methods.map((m) => m.id);
    expect(methodIds).toContain('jazzcash');
    expect(methodIds).toContain('easypaisa');
    expect(methodIds).toContain('cash');
    expect(methodIds).toContain('pay_at_table');
    expect(methodIds).not.toContain('card_online');
  });
});

describe('POST /api/payments/initiate (Validation & Offline Methods)', () => {
  it('rejects initiation without valid positive amount', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 0, method: 'cash' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('rejects negative amount', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: -100, method: 'cash' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('rejects unsupported raw card_online method', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 2000, method: 'card_online' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('successfully initiates cash payment', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1250, method: 'cash' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.method).toBe('cash');
    expect(res.body.amount).toBe(1250);
    expect(res.body.requiresOtp).toBe(false);
    expect(res.body.transactionRef).toMatch(/^CASH_/);
  });

  it('successfully initiates pay_at_table payment', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 3500, method: 'pay_at_table' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.method).toBe('pay_at_table');
    expect(res.body.amount).toBe(3500);
    expect(res.body.requiresOtp).toBe(false);
    expect(res.body.transactionRef).toMatch(/^TABLE_/);
  });
});

describe('JazzCash Sandbox API Flow', () => {
  it('rejects invalid Pakistani mobile number for JazzCash', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1500, method: 'jazzcash', mobileNumber: '0400123', cnicLast6: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/mobile number/i);
  });

  it('rejects JazzCash initiation without 6-digit CNIC', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1500, method: 'jazzcash', mobileNumber: '03001234567', cnicLast6: '12' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toMatch(/CNIC/i);
  });

  it('simulates insufficient balance decline for test number 03000000000', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 2500, method: 'jazzcash', mobileNumber: '03000000000', cnicLast6: '123456' });
    expect(res.status).toBe(402);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('Failed');
    expect(res.body.responseCode).toBe('101');
  });

  it('initiates signed JazzCash MWallet v2.0 payload and confirms with 4-digit MPIN', async () => {
    const initRes = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1850, method: 'jazzcash', mobileNumber: '+923001234567', cnicLast6: '654321' });

    expect(initRes.status).toBe(200);
    expect(initRes.body.success).toBe(true);
    expect(initRes.body.sandbox).toBe(true);
    expect(initRes.body.gateway).toBe('jazzcash_sandbox');
    expect(initRes.body.transactionRef).toMatch(/^JC_/);
    expect(initRes.body.requiresMpin).toBe(true);
    expect(initRes.body.gatewayPayloadPreview.pp_Amount).toBe('185000');
    expect(initRes.body.gatewayPayloadPreview.pp_SecureHash).toMatch(/^[0-9A-F]{64}$/);

    // Confirm with valid 4-digit MPIN
    const confirmRes = await request(unitApp)
      .post('/api/payments/sandbox/confirm')
      .send({ transactionRef: initRes.body.transactionRef, action: 'approve', mpin: '1234' });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.success).toBe(true);
    expect(confirmRes.body.status).toBe('Success');
    expect(confirmRes.body.responseCode).toBe('000');

    // Double confirmation rejected
    const replayRes = await request(unitApp)
      .post('/api/payments/sandbox/confirm')
      .send({ transactionRef: initRes.body.transactionRef, action: 'approve', mpin: '1234' });
    expect(replayRes.status).toBe(400);
  });

  it('declines JazzCash transaction when MPIN 0000 is entered', async () => {
    const initRes = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 900, method: 'jazzcash', mobileNumber: '03011234567', cnicLast6: '112233' });

    const confirmRes = await request(unitApp)
      .post('/api/payments/sandbox/confirm')
      .send({ transactionRef: initRes.body.transactionRef, action: 'approve', mpin: '0000' });

    expect(confirmRes.status).toBe(402);
    expect(confirmRes.body.success).toBe(false);
    expect(confirmRes.body.status).toBe('Failed');
    expect(confirmRes.body.responseCode).toBe('110');
  });

  it('returns 401 when an expired/invalid Bearer token is sent so client can silently refresh', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .set('Authorization', 'Bearer invalid.expired.token')
      .send({ amount: 1500, method: 'jazzcash', mobileNumber: '03001234567', cnicLast6: '123456' });
    expect(res.status).toBe(401);
  });

  it('falls back cleanly to local sandbox if remote sandbox has placeholder credentials', async () => {
    const prevRemote = process.env.JAZZCASH_SANDBOX_REMOTE;
    const prevMid = process.env.JAZZCASH_MERCHANT_ID;
    process.env.JAZZCASH_SANDBOX_REMOTE = 'true';
    process.env.JAZZCASH_MERCHANT_ID = 'MC_SANDBOX_MERCHANT';

    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1500, method: 'jazzcash', mobileNumber: '03001234567', cnicLast6: '123456' });

    process.env.JAZZCASH_SANDBOX_REMOTE = prevRemote;
    process.env.JAZZCASH_MERCHANT_ID = prevMid;

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.requiresMpin).toBe(true);
  });

  it('verifies JazzCash IPN callback pp_SecureHash signature', async () => {
    const initRes = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 2200, method: 'jazzcash', mobileNumber: '03021234567', cnicLast6: '998877' });

    const ref = initRes.body.transactionRef;

    // Tampered hash fails
    const badRes = await request(unitApp)
      .post('/api/payments/jazzcash/callback')
      .send({
        pp_ResponseCode: '000',
        pp_TxnRefNo: initRes.body.gatewayTxnId,
        ppmpf_1: ref,
        pp_SecureHash: 'A'.repeat(64),
      });
    expect(badRes.status).toBe(400);

    // Valid signed callback succeeds
    const callbackFields = {
      pp_Amount: '220000',
      pp_ResponseCode: '000',
      pp_ResponseMessage: 'Approved via JazzCash IPN',
      pp_TxnRefNo: initRes.body.gatewayTxnId,
      ppmpf_1: ref,
    };
    callbackFields.pp_SecureHash = computeJazzCashSecureHash(callbackFields);

    const goodRes = await request(unitApp)
      .post('/api/payments/jazzcash/callback')
      .send(callbackFields);
    expect(goodRes.status).toBe(200);
    expect(goodRes.body.success).toBe(true);
    expect(goodRes.body.status).toBe('Success');
  });
});

describe('EasyPaisa Sandbox API Flow', () => {
  it('rejects invalid mobile number for EasyPaisa', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1400, method: 'easypaisa', mobileNumber: '12345' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('simulates account limit decline for EasyPaisa test number 03450000000', async () => {
    const res = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1400, method: 'easypaisa', mobileNumber: '03450000000' });
    expect(res.status).toBe(402);
    expect(res.body.success).toBe(false);
    expect(res.body.status).toBe('Failed');
    expect(res.body.responseCode).toBe('0001');
  });

  it('initiates signed EasyPaisa MA payload, confirms via MPIN, and checks status', async () => {
    const initRes = await request(unitApp)
      .post('/api/payments/initiate')
      .send({
        amount: 3250,
        method: 'easypaisa',
        mobileNumber: '03451234567',
        email: 'patron@example.com',
      });

    expect(initRes.status).toBe(200);
    expect(initRes.body.success).toBe(true);
    expect(initRes.body.gateway).toBe('easypaisa_sandbox');
    expect(initRes.body.transactionRef).toMatch(/^EP_/);
    expect(initRes.body.requiresMpin).toBe(true);
    expect(initRes.body.gatewayPayloadPreview.transactionType).toBe('MA');
    expect(initRes.body.gatewayPayloadPreview.merchantHashedReq).toBeTruthy();

    const confirmRes = await request(unitApp)
      .post('/api/payments/sandbox/confirm')
      .send({ transactionRef: initRes.body.transactionRef, action: 'approve', mpin: '4321' });

    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.success).toBe(true);
    expect(confirmRes.body.status).toBe('Success');
    expect(confirmRes.body.responseCode).toBe('0000');

    const statusRes = await request(unitApp).get(
      `/api/payments/status/${initRes.body.transactionRef}`
    );
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.status).toBe('Success');
  });

  it('verifies EasyPaisa IPN callback storeId & signature', async () => {
    const initRes = await request(unitApp)
      .post('/api/payments/initiate')
      .send({ amount: 1100, method: 'easypaisa', mobileNumber: '03461234567' });

    const ref = initRes.body.transactionRef;

    const badRes = await request(unitApp)
      .post('/api/payments/easypaisa/callback')
      .send({
        orderId: ref,
        storeId: 'WRONG_STORE',
        responseCode: '0000',
        merchantHashedReq: 'invalid',
      });
    expect(badRes.status).toBe(400);

    const validFields = {
      orderId: ref,
      storeId: process.env.EASYPAISA_STORE_ID || '12345',
      transactionId: initRes.body.gatewayTxnId,
      responseCode: '0000',
      responseDesc: 'Approved via EasyPaisa IPN',
    };
    validFields.merchantHashedReq = computeEasyPaisaHash(validFields);

    const goodRes = await request(unitApp)
      .post('/api/payments/easypaisa/callback')
      .send(validFields);
    expect(goodRes.status).toBe(200);
    expect(goodRes.body.success).toBe(true);
    expect(goodRes.body.status).toBe('Success');
  });
});

describe('Removed Legacy Unsafe Payment Endpoints', () => {
  it('verify-otp endpoint remains removed (404)', async () => {
    const res = await request(unitApp)
      .post('/api/payments/verify-otp')
      .send({ transactionRef: 'TEST_123', otp: '123456' });
    expect(res.status).toBe(404);
  });

  it('tokenize-card endpoint remains removed (404)', async () => {
    const res = await request(unitApp)
      .post('/api/payments/tokenize-card')
      .send({ cardNumber: '4242424242424242' });
    expect(res.status).toBe(404);
  });
});

describe('Order Placement & Fraud Prevention with JazzCash/EasyPaisa (DB Integration)', () => {
  let userToken;
  let userId;
  let menuItem;
  let expectedOrderTotal;

  beforeAll(async () => {
    const uri = process.env.MONGO_URI;
    if (!uri) throw new Error('MONGO_URI is required to run integration tests');
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 20000 });
    } catch {
      // Retry once for transient Atlas DNS/network spikes during sequential test runs
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 20000 });
    }

    await User.deleteMany({ email: 'pay.quiz.user@test.com' });
    await MenuItem.deleteMany({ name: 'Sandbox Quiz Steak' });

    const regRes = await request(app).post('/api/auth/register').send({
      name: 'Quiz Wallet Diner',
      email: 'pay.quiz.user@test.com',
      password: 'Password123',
      phone: '03001234567',
    });
    userToken = regRes.body.token;
    userId = regRes.body.user.id || regRes.body.user._id;

    menuItem = await MenuItem.create({
      name: 'Sandbox Quiz Steak',
      description: 'Test dish for digital wallet verification',
      price: 1000,
      category: 'Mains',
      image: 'https://images.unsplash.com/photo-1544025162-d76694265947',
      isAvailable: true,
    });

    // 1000 + 5% service (50) + 15% tax (150) = 1200
    expectedOrderTotal = 1200;
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) {
      if (userId) {
        await Order.deleteMany({ user: userId });
        await PaymentTransaction.deleteMany({ userId });
      }
      await MenuItem.deleteMany({ name: 'Sandbox Quiz Steak' });
      await User.deleteMany({ email: 'pay.quiz.user@test.com' });
      await mongoose.disconnect();
    }
  });

  it('rejects JazzCash order without verified paymentRef', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        items: [{ menuItem: String(menuItem._id), quantity: 1 }],
        orderType: 'Dine-in',
        paymentMethod: 'jazzcash',
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/paymentRef|reference/i);
  });

  it('rejects JazzCash order when paymentRef is still Pending', async () => {
    const initRes = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        amount: expectedOrderTotal,
        method: 'jazzcash',
        mobileNumber: '03001234567',
        cnicLast6: '123456',
      });
    expect(initRes.status).toBe(200);

    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        items: [{ menuItem: String(menuItem._id), quantity: 1 }],
        orderType: 'Dine-in',
        paymentMethod: 'jazzcash',
        paymentRef: initRes.body.transactionRef,
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not been confirmed/i);
  });

  it('rejects order when confirmed wallet amount is less than order total', async () => {
    const initRes = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        amount: 500,
        method: 'easypaisa',
        mobileNumber: '03451234567',
      });

    await request(app)
      .post('/api/payments/sandbox/confirm')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ transactionRef: initRes.body.transactionRef, action: 'approve', mpin: '1234' });

    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        items: [{ menuItem: String(menuItem._id), quantity: 1 }],
        orderType: 'Takeaway',
        paymentMethod: 'easypaisa',
        paymentRef: initRes.body.transactionRef,
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/does not match/i);
  });

  it('places Paid JazzCash order, prevents double-spend, and sets Refunded on cancel', async () => {
    const initRes = await request(app)
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        amount: expectedOrderTotal,
        method: 'jazzcash',
        mobileNumber: '03001234567',
        cnicLast6: '123456',
      });

    const confirmRes = await request(app)
      .post('/api/payments/sandbox/confirm')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ transactionRef: initRes.body.transactionRef, action: 'approve', mpin: '1234' });
    expect(confirmRes.status).toBe(200);

    // Place order with verified ref (including promoCode: null regression check)
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        items: [{ menuItem: String(menuItem._id), quantity: 1 }],
        orderType: 'Dine-in',
        tableNumber: 'Table A-02',
        promoCode: null,
        paymentMethod: 'jazzcash',
        paymentRef: initRes.body.transactionRef,
      });

    expect(orderRes.status).toBe(201);
    expect(orderRes.body.paymentMethod).toBe('jazzcash');
    expect(orderRes.body.paymentStatus).toBe('Paid');
    expect(orderRes.body.paymentRef).toBe(initRes.body.transactionRef);
    expect(orderRes.body.paidAt).toBeTruthy();

    // Replay same paymentRef fails with 409 Conflict
    const replayOrderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        items: [{ menuItem: String(menuItem._id), quantity: 1 }],
        orderType: 'Dine-in',
        paymentMethod: 'jazzcash',
        paymentRef: initRes.body.transactionRef,
      });
    expect(replayOrderRes.status).toBe(409);

    // Cancel Pending Paid order -> paymentStatus becomes Refunded
    const cancelRes = await request(app)
      .patch(`/api/orders/${orderRes.body._id}/status`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ status: 'Cancelled' });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.status).toBe('Cancelled');
    expect(cancelRes.body.paymentStatus).toBe('Refunded');
  });
});
