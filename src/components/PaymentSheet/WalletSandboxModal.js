import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import { brand } from '../../config/brand';
import { styles } from './paymentStyles';

export default function WalletSandboxModal({
  visible,
  transaction,
  isProcessing,
  errorMessage,
  onApprove,
  onDecline,
  onClose,
}) {
  const { colors, shadows } = useTheme();
  const [mpin, setMpin] = useState('1234');

  useEffect(() => {
    if (visible) {
      setMpin('1234');
    }
  }, [visible, transaction?.transactionRef]);

  if (!visible || !transaction) return null;

  const isJazz = transaction.method === 'jazzcash';
  const accentColor = isJazz ? colors.jazzcash : colors.easypaisa;
  const tintColor = isJazz ? colors.jazzcashTint : colors.easypaisaTint;
  const providerTitle = isJazz ? 'JazzCash MWallet Sandbox' : 'EasyPaisa MA Sandbox';
  const signaturePreview =
    transaction?.gatewayPayloadPreview?.pp_SecureHash ||
    transaction?.gatewayPayloadPreview?.merchantHashedReq ||
    '';

  const isValidPin = /^\d{4}$/.test(mpin);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View
        style={[
          styles.modalBackdrop,
          { backgroundColor: colors.modalOverlay },
        ]}
      >
        <View
          style={[
            styles.modalCard,
            { backgroundColor: colors.card, borderColor: colors.cardBorder },
            shadows.cardLight,
          ]}
        >
          <View style={styles.modalTopRow}>
            <View style={styles.modalBrandRow}>
              <View style={[styles.iconBox, { backgroundColor: tintColor, marginRight: 0 }]}>
                <Ionicons
                  name={isJazz ? 'phone-portrait-outline' : 'wallet-outline'}
                  size={22}
                  color={accentColor}
                />
              </View>
              <View>
                <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                  {providerTitle}
                </Text>
                <Text style={[styles.modalSubtitle, { color: accentColor }]}>
                  SANDBOX API • {brand.appName}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              onPress={onClose}
              disabled={isProcessing}
              accessibilityRole="button"
              accessibilityLabel="Close payment prompt"
            >
              <Ionicons name="close" size={22} color={colors.mutedText} />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.amountBox,
              { backgroundColor: colors.surfaceSubtle, borderColor: colors.subtleBorder },
            ]}
          >
            <Text style={[styles.amountCaption, { color: colors.mutedText }]}>
              Payable Total
            </Text>
            <Text style={[styles.amountValue, { color: accentColor }]}>
              {brand.formatPrice(transaction.amount)}
            </Text>
          </View>

          <View style={styles.metaRow}>
            <Text style={[styles.metaLabel, { color: colors.mutedText }]}>Account</Text>
            <Text style={[styles.metaValue, { color: colors.textPrimary }]}>
              {transaction.maskedMobile || '03XX***XXXX'}
            </Text>
          </View>
          <View style={styles.metaRow}>
            <Text style={[styles.metaLabel, { color: colors.mutedText }]}>Merchant Ref</Text>
            <Text style={[styles.metaValue, { color: colors.textPrimary }]} numberOfLines={1}>
              {transaction.transactionRef}
            </Text>
          </View>
          <View style={styles.metaRow}>
            <Text style={[styles.metaLabel, { color: colors.mutedText }]}>Gateway Txn</Text>
            <Text style={[styles.metaValue, { color: colors.textPrimary }]} numberOfLines={1}>
              {transaction.gatewayTxnId || 'Pending'}
            </Text>
          </View>

          {signaturePreview ? (
            <View
              style={[
                styles.hashBox,
                { backgroundColor: colors.surfaceSubtle, borderColor: colors.subtleBorder },
              ]}
            >
              <Text style={[styles.hashLabel, { color: colors.textSecondary }]}>
                {isJazz ? 'Signed pp_SecureHash (HMAC-SHA256)' : 'Signed merchantHashedReq'}
              </Text>
              <Text
                style={[styles.hashCode, { color: colors.mutedText }]}
                numberOfLines={1}
                ellipsizeMode="middle"
              >
                {signaturePreview}
              </Text>
            </View>
          ) : null}

          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            Enter 4-Digit Sandbox MPIN / PIN (use 0000 to test decline)
          </Text>
          <TextInput
            value={mpin}
            onChangeText={(txt) => setMpin(txt.replace(/\D/g, '').slice(0, 4))}
            keyboardType="number-pad"
            maxLength={4}
            placeholder="••••"
            placeholderTextColor={colors.placeholder}
            style={[
              styles.mpinInput,
              {
                backgroundColor: colors.inputBackground,
                borderColor: errorMessage ? colors.error : accentColor,
                color: colors.textPrimary,
              },
            ]}
            accessibilityLabel="Sandbox MPIN"
          />

          {errorMessage ? (
            <Text style={[styles.inlineErrorText, { color: colors.error, textAlign: 'center' }]}>
              {errorMessage}
            </Text>
          ) : null}

          <View style={styles.modalActions}>
            <TouchableOpacity
              onPress={() => onApprove?.(mpin)}
              disabled={isProcessing || !isValidPin}
              activeOpacity={0.85}
              style={[
                styles.primaryModalBtn,
                {
                  backgroundColor: accentColor,
                  opacity: isProcessing || !isValidPin ? 0.6 : 1,
                },
              ]}
            >
              {isProcessing ? (
                <ActivityIndicator size="small" color={colors.onPrimary} />
              ) : (
                <>
                  <Ionicons
                    name="shield-checkmark-outline"
                    size={18}
                    color={colors.onPrimary}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={[styles.primaryModalBtnText, { color: colors.onPrimary }]}>
                    Authorize Sandbox Payment
                  </Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => onDecline?.()}
              disabled={isProcessing}
              activeOpacity={0.8}
              style={[
                styles.secondaryModalBtn,
                {
                  backgroundColor: colors.surfaceSubtle,
                  borderColor: colors.error,
                },
              ]}
            >
              <Ionicons
                name="close-circle-outline"
                size={16}
                color={colors.error}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.secondaryModalBtnText, { color: colors.error }]}>
                Simulate Decline / Cancel
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}
