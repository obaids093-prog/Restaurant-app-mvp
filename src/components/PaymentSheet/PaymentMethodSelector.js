import React from 'react';
import { View, Text, TouchableOpacity, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../context/ThemeContext';
import { styles } from './paymentStyles';

export const METHODS = [
  {
    id: 'jazzcash',
    name: 'JazzCash Mobile Account',
    icon: 'phone-portrait-outline',
    colorKey: 'jazzcash',
    tintKey: 'jazzcashTint',
    perk: 'Instant MWallet + CNIC authorization (Sandbox)',
    sandbox: true,
  },
  {
    id: 'easypaisa',
    name: 'EasyPaisa Mobile Account',
    icon: 'wallet-outline',
    colorKey: 'easypaisa',
    tintKey: 'easypaisaTint',
    perk: 'Direct EasyPaisa MA push approval (Sandbox)',
    sandbox: true,
  },
  {
    id: 'pay_at_table',
    name: 'Pay at Table (Dine-in)',
    icon: 'restaurant-outline',
    colorKey: 'payAtTable',
    perk: 'Cash or Card directly with server',
    sandbox: false,
  },
  {
    id: 'cash',
    name: 'Cash on Counter / Delivery',
    icon: 'cash-outline',
    colorKey: 'cashNeutral',
    perk: 'Settle in cash upon counter or doorstep handoff',
    sandbox: false,
  },
];

export default function PaymentMethodSelector({
  selectedMethod,
  onSelectMethod,
  orderType = 'Dine-in',
  walletMobile = '',
  onChangeWalletMobile,
  walletCnic = '',
  onChangeWalletCnic,
  walletError = '',
}) {
  const { colors } = useTheme();

  const isDineIn = String(orderType).toLowerCase().includes('dine');
  const filteredMethods = isDineIn
    ? METHODS.filter((m) => m.id !== 'cash')
    : METHODS.filter((m) => m.id !== 'pay_at_table');

  const isWalletSelected =
    selectedMethod === 'jazzcash' || selectedMethod === 'easypaisa';
  const activeWalletAccent =
    selectedMethod === 'jazzcash' ? colors.jazzcash : colors.easypaisa;
  const activeWalletTint =
    selectedMethod === 'jazzcash' ? colors.jazzcashTint : colors.easypaisaTint;

  return (
    <View style={styles.container}>
      <View style={styles.sectionHeaderRow}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          Payment Method
        </Text>
        <View
          style={[
            styles.sandboxHeaderPill,
            { backgroundColor: colors.primaryTint },
          ]}
        >
          <Text style={[styles.sandboxHeaderPillText, { color: colors.primary }]}>
            PKR • SANDBOX READY
          </Text>
        </View>
      </View>

      <View style={styles.methodsGrid}>
        {filteredMethods.map((m) => {
          const isSelected = selectedMethod === m.id;
          const accentColor = colors[m.colorKey] || colors.primary;
          const tintColor = m.tintKey ? colors[m.tintKey] : `${accentColor}1F`;

          return (
            <TouchableOpacity
              key={m.id}
              activeOpacity={0.85}
              onPress={() => onSelectMethod(m.id)}
              style={[
                styles.methodCard,
                {
                  backgroundColor: isSelected ? colors.surface : colors.card,
                  borderColor: isSelected ? accentColor : colors.cardBorder,
                },
              ]}
              accessibilityRole="radio"
              accessibilityState={{ selected: isSelected }}
              accessibilityLabel={`${m.name}: ${m.perk}`}
            >
              <View style={[styles.iconBox, { backgroundColor: tintColor }]}>
                <Ionicons name={m.icon} size={22} color={accentColor} />
              </View>

              <View style={styles.methodContent}>
                <View style={styles.methodNameRow}>
                  <Text style={[styles.methodName, { color: colors.textPrimary }]}>
                    {m.name}
                  </Text>
                  {m.sandbox && (
                    <View
                      style={[
                        styles.sandboxTag,
                        { backgroundColor: tintColor },
                      ]}
                    >
                      <Text style={[styles.sandboxTagText, { color: accentColor }]}>
                        SANDBOX
                      </Text>
                    </View>
                  )}
                </View>
                <Text style={[styles.perkBadge, { color: accentColor }]}>
                  {m.perk}
                </Text>
              </View>

              <View
                style={[
                  styles.radioOuter,
                  { borderColor: isSelected ? accentColor : colors.mutedText },
                ]}
              >
                {isSelected && (
                  <View style={[styles.radioInner, { backgroundColor: accentColor }]} />
                )}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>

      {isWalletSelected && (
        <View
          style={[
            styles.walletFormCard,
            {
              backgroundColor: colors.card,
              borderColor: walletError ? colors.error : activeWalletAccent,
            },
          ]}
        >
          <View style={styles.walletFormHeader}>
            <Text style={[styles.walletFormTitle, { color: colors.textPrimary }]}>
              {selectedMethod === 'jazzcash'
                ? 'JazzCash MWallet Account Details'
                : 'EasyPaisa Mobile Account Details'}
            </Text>
            <View style={[styles.sandboxTag, { backgroundColor: activeWalletTint }]}>
              <Text style={[styles.sandboxTagText, { color: activeWalletAccent }]}>
                TEST API
              </Text>
            </View>
          </View>

          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            Mobile Account Number (03XX-XXXXXXX)
          </Text>
          <View
            style={[
              styles.walletInputWrap,
              {
                backgroundColor: colors.inputBackground,
                borderColor: colors.inputBorder,
              },
            ]}
          >
            <Ionicons name="call-outline" size={16} color={activeWalletAccent} />
            <TextInput
              value={walletMobile}
              onChangeText={(txt) =>
                onChangeWalletMobile?.(txt.replace(/[^\d+-\s]/g, '').slice(0, 14))
              }
              placeholder="03001234567"
              placeholderTextColor={colors.placeholder}
              keyboardType="phone-pad"
              style={[styles.walletInput, { color: colors.textPrimary }]}
              accessibilityLabel="Wallet Mobile Number"
            />
          </View>

          {selectedMethod === 'jazzcash' && (
            <>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                CNIC Last 6 Digits (Required by JazzCash v2.0)
              </Text>
              <View
                style={[
                  styles.walletInputWrap,
                  {
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              >
                <Ionicons name="card-outline" size={16} color={activeWalletAccent} />
                <TextInput
                  value={walletCnic}
                  onChangeText={(txt) =>
                    onChangeWalletCnic?.(txt.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="123456"
                  placeholderTextColor={colors.placeholder}
                  keyboardType="number-pad"
                  maxLength={6}
                  style={[styles.walletInput, { color: colors.textPrimary }]}
                  accessibilityLabel="CNIC Last 6 Digits"
                />
              </View>
            </>
          )}

          {walletError ? (
            <Text style={[styles.inlineErrorText, { color: colors.error }]}>
              {walletError}
            </Text>
          ) : null}

          <Text style={[styles.hintText, { color: colors.mutedText }]}>
            {selectedMethod === 'jazzcash'
              ? 'Sandbox Tip: Use any valid 03XX number + 6-digit CNIC (e.g. 123456). Number 03000000000 simulates insufficient balance.'
              : 'Sandbox Tip: Use any valid 03XX number. Number 03450000000 simulates an account limit decline.'}
          </Text>
        </View>
      )}
    </View>
  );
}
