const express = require('express');
const router = express.Router();
const { optionalProtect } = require('../middleware/auth');
const {
  getPaymentMethods,
  initiatePayment,
  confirmSandboxPayment,
  handleJazzCashCallback,
  handleEasyPaisaCallback,
  getPaymentStatus,
} = require('../controllers/paymentController');

router.get('/methods', getPaymentMethods);
router.post('/initiate', optionalProtect, initiatePayment);
router.post('/sandbox/confirm', optionalProtect, confirmSandboxPayment);
router.post('/jazzcash/callback', handleJazzCashCallback);
router.post('/easypaisa/callback', handleEasyPaisaCallback);
router.get('/status/:transactionRef', optionalProtect, getPaymentStatus);

module.exports = router;
