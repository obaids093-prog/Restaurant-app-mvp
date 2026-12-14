const mongoose = require('mongoose');

const paymentTransactionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false,
    },
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order',
      required: false,
    },
    amount: {
      type: Number,
      required: true,
      min: [1, 'Amount must be greater than zero'],
    },
    currency: {
      type: String,
      default: 'PKR',
    },
    method: {
      type: String,
      enum: ['cash', 'pay_at_table', 'jazzcash', 'easypaisa'],
      required: true,
    },
    gateway: {
      type: String,
      enum: ['offline', 'jazzcash_sandbox', 'easypaisa_sandbox'],
      default: 'offline',
    },
    status: {
      type: String,
      enum: ['Pending', 'Success', 'Failed'],
      default: 'Pending',
    },
    transactionRef: {
      type: String,
      required: true,
      unique: true,
    },
    gatewayTxnId: {
      type: String,
      default: '',
    },
    responseCode: {
      type: String,
      default: '',
    },
    responseMessage: {
      type: String,
      default: '',
    },
    mobileNumber: {
      type: String,
      default: '',
    },
    sandboxMode: {
      type: Boolean,
      default: true,
    },
    paidAt: {
      type: Date,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: true,
  }
);

paymentTransactionSchema.index({ orderId: 1 });
paymentTransactionSchema.index({ gatewayTxnId: 1 });

module.exports = mongoose.model('PaymentTransaction', paymentTransactionSchema);
