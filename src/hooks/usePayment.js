import { useState, useCallback, useEffect, useRef } from 'react';
import apiClient from '../api/client';

/**
 * Custom hook encapsulating all payment gateway API interactions
 * (JazzCash Sandbox, EasyPaisa Sandbox, Cash, Pay-at-Table).
 * Strictly honors Section 4 Layer Rules by routing HTTP through apiClient.
 */
export function usePayment() {
  const [methods, setMethods] = useState([]);
  const [isLoadingMethods, setIsLoadingMethods] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [pendingTransaction, setPendingTransaction] = useState(null);
  const [paymentError, setPaymentError] = useState('');

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchPaymentMethods = useCallback(async () => {
    setIsLoadingMethods(true);
    try {
      const res = await apiClient('/api/payments/methods');
      if (isMountedRef.current && Array.isArray(res?.methods)) {
        setMethods(res.methods);
      }
      return res;
    } catch (err) {
      return null;
    } finally {
      if (isMountedRef.current) {
        setIsLoadingMethods(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchPaymentMethods().catch(() => {});
  }, [fetchPaymentMethods]);

  const initiatePayment = useCallback(
    async ({ amount, method, orderId, mobileNumber, cnicLast6, email }) => {
      setIsProcessing(true);
      setPaymentError('');
      try {
        const body = { amount, method };
        if (orderId) body.orderId = orderId;
        if (mobileNumber) body.mobileNumber = mobileNumber;
        if (cnicLast6) body.cnicLast6 = cnicLast6;
        if (email) body.email = email;

        const res = await apiClient('/api/payments/initiate', {
          method: 'POST',
          body,
        });

        if (isMountedRef.current) {
          setPendingTransaction(res);
        }
        return res;
      } catch (err) {
        const msg = err?.message || 'Unable to initiate sandbox payment.';
        if (isMountedRef.current) {
          setPaymentError(msg);
        }
        throw err;
      } finally {
        if (isMountedRef.current) {
          setIsProcessing(false);
        }
      }
    },
    []
  );

  const confirmSandboxPayment = useCallback(
    async ({ transactionRef, action = 'approve', mpin, reason }) => {
      setIsProcessing(true);
      setPaymentError('');
      try {
        const body = { transactionRef, action };
        if (mpin) body.mpin = mpin;
        if (reason) body.reason = reason;

        const res = await apiClient('/api/payments/sandbox/confirm', {
          method: 'POST',
          body,
        });

        if (isMountedRef.current) {
          setPendingTransaction(res);
        }
        return res;
      } catch (err) {
        const msg = err?.message || 'Sandbox confirmation failed.';
        if (isMountedRef.current) {
          setPaymentError(msg);
        }
        throw err;
      } finally {
        if (isMountedRef.current) {
          setIsProcessing(false);
        }
      }
    },
    []
  );

  const checkPaymentStatus = useCallback(async (transactionRef) => {
    if (!transactionRef) return null;
    return apiClient(`/api/payments/status/${encodeURIComponent(transactionRef)}`);
  }, []);

  const resetPaymentState = useCallback(() => {
    setPendingTransaction(null);
    setPaymentError('');
  }, []);

  return {
    methods,
    isLoadingMethods,
    isProcessing,
    pendingTransaction,
    paymentError,
    setPaymentError,
    fetchPaymentMethods,
    initiatePayment,
    confirmSandboxPayment,
    checkPaymentStatus,
    resetPaymentState,
  };
}

export default usePayment;
