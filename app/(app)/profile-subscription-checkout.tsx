import { Alert } from '@/components/ThemedAlert';
import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BackHandler,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import RazorpayCheckout from 'react-native-razorpay';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RunningLoader } from '../../components/common/RunningLoader';
import { useTabZoomTransitionClose } from '../../components/navigation/TabZoomTransition';
import { useTheme } from '../../contexts/ThemeContext';
import { getBackendErrorMessage } from '../../service/api';
import { useAuth } from '../../service/auth';
import {
  isSubscriptionPurchaseBlocked,
  subscriptionAPI,
  type GSTState,
  type SubscriptionBillingDetails,
  type SubscriptionCheckoutValidation,
  type SubscriptionPlan,
  type SubscriptionPlanListResponse,
  type SubscriptionPricing,
  type UserSubscription,
} from '../../src/services/subscriptionApi';
import { normalizeSubscriptionBilling } from '../../src/utils/subscriptionBilling';

const SUBSCRIPTION_GREEN = '#00E676';
const SUBSCRIPTION_BLACK = '#111111';

type BillingFieldProps = {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  keyboardType?: 'default' | 'email-address' | 'number-pad';
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  multiline?: boolean;
};

function BillingField({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType = 'default',
  autoCapitalize = 'sentences',
  multiline = false,
}: BillingFieldProps) {
  const { colors } = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: colors.text }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.textTertiary}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
        autoCorrect={false}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'center'}
        style={[
          styles.input,
          multiline && styles.multilineInput,
          { backgroundColor: colors.surfaceRaised, borderColor: colors.border, color: colors.text },
        ]}
      />
    </View>
  );
}

function formatCurrency(value: string | number, currency: string) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return `${currency} ${value}`;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

function getPlanList(data: SubscriptionPlanListResponse) {
  return Array.isArray(data) ? data : data.results ?? [];
}

function getSingleParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function getCheckoutErrorDetails(error: unknown) {
  const checkoutError = error as { code?: number | string; description?: string; reason?: string; message?: string };
  const errorText = [checkoutError?.description, checkoutError?.reason, checkoutError?.message]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const wasCancelled = String(checkoutError?.code) === '2'
    || /cancel(?:led|ed)?|user closed|user exited/.test(errorText);
  return { wasCancelled, errorText };
}

export default function SubscriptionCheckoutScreen() {
  const { colors } = useTheme();
  const closeTransition = useTabZoomTransitionClose();
  const { user } = useAuth();
  const params = useLocalSearchParams<{ planId?: string | string[]; pricingId?: string | string[] }>();
  const planId = Number(getSingleParam(params.planId));
  const pricingId = Number(getSingleParam(params.pricingId));
  const [plan, setPlan] = useState<SubscriptionPlan | null>(null);
  const [pricing, setPricing] = useState<SubscriptionPricing | null>(null);
  const [current, setCurrent] = useState<UserSubscription | null>(null);
  const [trialEligible, setTrialEligible] = useState(false);
  const [states, setStates] = useState<GSTState[]>([]);
  const [confirmationText, setConfirmationText] = useState('');
  const [confirmationError, setConfirmationError] = useState<string | null>(null);
  const [billing, setBilling] = useState<SubscriptionBillingDetails>({
    billing_email: '',
    gst_registered: false,
    gst_declaration_accepted: false,
    gst_company_name: '',
    gstin: '',
    billing_address: '',
    billing_state_code: '',
    billing_postal_code: '',
  });
  const [taxPreview, setTaxPreview] = useState<SubscriptionCheckoutValidation | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isStatePickerOpen, setIsStatePickerOpen] = useState(false);

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    try {
      if (!Number.isInteger(planId) || planId <= 0 || !Number.isInteger(pricingId) || pricingId <= 0) {
        throw new Error('The selected plan or price is invalid. Return to plans and select it again.');
      }

      const [plansResponse, currentResponse, statesResponse] = await Promise.all([
        subscriptionAPI.getPlans(),
        subscriptionAPI.getCurrent(),
        subscriptionAPI.getGSTStates(),
      ]);
      if (statesResponse.data.length === 0) {
        throw new Error('Billing state options are unavailable. Retry checkout in a moment.');
      }
      const activePlans = getPlanList(plansResponse.data)
        .filter(item => item.status === 'active')
        .map(item => ({
          ...item,
          pricing: (item.pricing || []).filter(itemPricing => itemPricing.is_active),
          features: (item.features || []).filter(feature => feature.is_active),
        }));
      const selectedPlan = activePlans.find(item => item.id === planId);
      const selectedPricing = selectedPlan?.pricing.find(item => item.id === pricingId);
      if (!selectedPlan || !selectedPricing) {
        throw new Error('This plan or price is no longer available. Return to plans and choose an active option.');
      }

      setPlan(selectedPlan);
      setPricing(selectedPricing);
      setCurrent(currentResponse.data.subscription);
      setTrialEligible(currentResponse.data.trial_eligible);
      setStates(statesResponse.data);
      setConfirmationText('');
      setConfirmationError(null);
      setBilling(previous => ({ ...previous, gst_declaration_accepted: false }));
      try {
        const confirmationResponse = await subscriptionAPI.getGSTConfirmation();
        const gstConfirmationText = confirmationResponse.data.gst_confirmation_text?.trim();
        if (!gstConfirmationText) throw new Error('GST confirmation wording is unavailable.');
        setConfirmationText(gstConfirmationText);
      } catch (confirmationRequestError) {
        setConfirmationError(getBackendErrorMessage(confirmationRequestError, 'GST confirmation wording is unavailable.'));
      }
      setTaxPreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      setBilling(previous => {
        const previousStateIsValid = statesResponse.data.some(state => state.code === previous.billing_state_code);
        const currentStateIsValid = statesResponse.data.some(
          state => state.code === currentResponse.data.subscription?.billing_state_code,
        );
        return {
          ...previous,
          billing_email: previous.billing_email || currentResponse.data.user_email || user?.email || '',
          billing_state_code: previousStateIsValid
            ? previous.billing_state_code
            : currentStateIsValid
              ? currentResponse.data.subscription?.billing_state_code ?? ''
              : '',
        };
      });
    } catch (loadError) {
      setError(getBackendErrorMessage(loadError, 'Unable to load checkout details.'));
    } finally {
      setLoading(false);
    }
  }, [planId, pricingId, user?.email]);

  useFocusEffect(useCallback(() => {
    void loadData();
  }, [loadData]));

  const handleClose = useCallback(() => {
    const close = () => {
      if (router.canGoBack()) router.back();
      else router.replace('/(app)/profile/subscription');
    };
    if (closeTransition) closeTransition(close);
    else close();
  }, [closeTransition]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleClose();
      return true;
    });
    return () => subscription.remove();
  }, [handleClose]));

  const billingPayload = useMemo(() => normalizeSubscriptionBilling(billing), [billing]);
  const billingReady = Boolean(
    billingPayload.billing_email
    && billingPayload.billing_state_code
    && (!billingPayload.gst_registered || (
      billingPayload.gst_declaration_accepted
      && billingPayload.gst_company_name
      && billingPayload.gstin
      && billingPayload.billing_address
      && billingPayload.billing_postal_code
      && confirmationText
    )),
  );

  useEffect(() => {
    if (!plan || !pricing || !billingReady) return undefined;

    let active = true;
    const timeout = setTimeout(() => {
      setPreviewLoading(true);
      setPreviewError(null);
      void subscriptionAPI.validateCheckout(plan.id, pricing.id, billingPayload)
        .then(({ data }) => {
          if (active) setTaxPreview(data);
        })
        .catch(previewRequestError => {
          if (active) setPreviewError(getBackendErrorMessage(previewRequestError, 'Could not validate billing details.'));
        })
        .finally(() => {
          if (active) setPreviewLoading(false);
        });
    }, 350);

    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [billingPayload, billingReady, plan, pricing]);

  const selectedState = states.find(state => state.code === billing.billing_state_code);
  const purchaseBlocked = isSubscriptionPurchaseBlocked(current);
  const hasFreeTrial = Boolean(plan?.is_recurring && plan.trial_days > 0 && trialEligible);

  const updateBilling = <K extends keyof SubscriptionBillingDetails>(
    key: K,
    value: SubscriptionBillingDetails[K],
  ) => {
    setTaxPreview(null);
    setPreviewError(null);
    setPreviewLoading(false);
    setBilling(previous => ({ ...previous, [key]: value }));
  };

  const toggleGSTRegistration = () => {
    setTaxPreview(null);
    setPreviewError(null);
    setPreviewLoading(false);
    setBilling(previous => {
      const gstRegistered = !previous.gst_registered;
      return {
        ...previous,
        gst_registered: gstRegistered,
        ...(gstRegistered ? {} : {
          gst_declaration_accepted: false,
          gst_company_name: '',
          gstin: '',
          billing_address: '',
          billing_postal_code: '',
        }),
      };
    });
  };

  const handleContinue = async () => {
    if (!plan || !pricing || !billingReady || error || loading) return;
    if (purchaseBlocked) {
      setCheckoutError('Cancel your current subscription before selecting another plan.');
      return;
    }

    setBusy(true);
    setCheckoutError(null);
    try {
      const validation = (await subscriptionAPI.validateCheckout(plan.id, pricing.id, billingPayload)).data;
      setTaxPreview(validation);
      if (
        validation.plan_name !== plan.name
        || validation.currency.toUpperCase() !== pricing.currency.toUpperCase()
        || Number(validation.tax.total).toFixed(2) !== Number(pricing.amount).toFixed(2)
      ) {
        throw new Error('Plan details or pricing changed. Return to plans and review the updated offer.');
      }

      const created = (await subscriptionAPI.create(plan.id, pricing.id, billingPayload)).data;
      if (
        created.subscription.currency.toUpperCase() !== validation.currency.toUpperCase()
        || Number(created.subscription.amount).toFixed(2) !== Number(validation.tax.total).toFixed(2)
      ) {
        throw new Error('The plan price changed during checkout. No payment was opened; return to plans and review the updated price.');
      }
      const expectedTrialDays = hasFreeTrial ? plan.trial_days : 0;
      if (created.subscription.trial_days !== expectedTrialDays) {
        throw new Error('Trial eligibility changed. No payment was opened; return to plans and review the updated offer.');
      }

      const recurringSubscriptionId = created.checkout.mode === 'subscription'
        ? created.checkout.subscription_id || created.checkout.subscription?.id
        : undefined;
      if (created.checkout.mode === 'subscription' && !recurringSubscriptionId) {
        throw new Error('The backend did not return a Razorpay subscription ID.');
      }

      const checkoutResult = created.checkout.mode === 'payment'
        ? await RazorpayCheckout.open({
            key: created.razorpay_key_id,
            name: 'ZYRun',
            description: `${plan.name} subscription`,
            currency: created.checkout.order.currency || pricing.currency,
            amount: String(created.checkout.order.amount),
            order_id: created.checkout.order.id,
            prefill: {
              name: user?.username || '',
              email: billingPayload.billing_email,
              contact: user?.phone_number || '',
            },
            theme: { color: SUBSCRIPTION_GREEN },
          })
        : await RazorpayCheckout.open({
            key: created.razorpay_key_id,
            name: 'ZYRun',
            description: `${plan.name} subscription`,
            subscription_id: recurringSubscriptionId!,
            prefill: {
              name: user?.username || '',
              email: billingPayload.billing_email,
              contact: user?.phone_number || '',
            },
            theme: { color: SUBSCRIPTION_GREEN },
          });

      const signature = checkoutResult.razorpay_signature;
      const paymentId = checkoutResult.razorpay_payment_id;
      if (!signature || !paymentId) {
        throw new Error('Checkout did not return the payment verification details.');
      }
      if (created.checkout.mode === 'payment') {
        await subscriptionAPI.verifyOneTime({
          razorpay_order_id: created.checkout.order.id,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
        });
      } else {
        await subscriptionAPI.verify({
          razorpay_subscription_id: recurringSubscriptionId!,
          razorpay_payment_id: paymentId,
          razorpay_signature: signature,
        });
      }
      Alert.alert('Payment verified', 'Your subscription status has been updated.', [
        { text: 'OK', onPress: handleClose },
      ]);
    } catch (purchaseError) {
      const { wasCancelled } = getCheckoutErrorDetails(purchaseError);
      if (wasCancelled) {
        Alert.alert('Payment canceled', 'You haven’t been charged. You can try again whenever you’re ready.');
      } else {
        setCheckoutError(getBackendErrorMessage(purchaseError, 'Payment could not be completed. Please try again.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const surface = { backgroundColor: colors.surface, borderColor: colors.border };
  const period = plan
    ? `${plan.duration_months} ${plan.duration_months === 1 ? 'month' : 'months'}`
    : '';
  const taxRows = taxPreview?.tax.tax_type === 'intra_state'
    ? [
        { label: 'CGST', amount: taxPreview.tax.cgst },
        { label: 'SGST', amount: taxPreview.tax.sgst },
      ]
    : taxPreview
      ? [{ label: 'IGST', amount: taxPreview.tax.igst }]
      : [];

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleClose} style={[styles.backButton, { backgroundColor: colors.surfaceRaised }]} accessibilityRole="button" accessibilityLabel="Back to plans">
          <Feather name="chevron-left" size={23} color={colors.text} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text style={[styles.title, { color: colors.text }]}>Checkout</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Review billing details before payment</Text>
        </View>
      </View>

      {loading && !plan ? (
        <View style={styles.center}><RunningLoader size={64} label="Loading checkout..." /></View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void loadData()} tintColor={colors.primary} />}
        >
          {error ? (
            <View style={[styles.notice, surface]}>
              <Feather name="alert-circle" size={20} color="#F59E0B" />
              <Text style={[styles.noticeText, { color: colors.text }]}>{error}</Text>
              <TouchableOpacity onPress={() => void loadData()}><Text style={[styles.retry, { color: colors.primary }]}>Retry</Text></TouchableOpacity>
              <TouchableOpacity onPress={handleClose}><Text style={[styles.retry, { color: colors.textSecondary }]}>Back to plans</Text></TouchableOpacity>
            </View>
          ) : plan && pricing ? (
            <>
              {purchaseBlocked ? (
                <View style={[styles.notice, surface]}>
                  <Feather name="alert-circle" size={20} color="#F59E0B" />
                  <Text style={[styles.noticeText, { color: colors.text }]}>You already have a subscription that must be cancelled before you can purchase another plan.</Text>
                </View>
              ) : null}

              <View style={[styles.card, surface]}>
                <TouchableOpacity onPress={handleClose} style={styles.backToPlans} accessibilityRole="button">
                  <Feather name="arrow-left" size={15} color={SUBSCRIPTION_GREEN} />
                  <Text style={[styles.backToPlansText, { color: SUBSCRIPTION_GREEN }]}>Back to plans</Text>
                </TouchableOpacity>
                <Text style={[styles.planTitle, { color: colors.text }]}>{plan.name}</Text>
                <Text style={[styles.planSubtitle, { color: colors.textSecondary }]}>Subscription plan</Text>
                {plan.description ? <Text style={[styles.description, { color: colors.textSecondary }]}>{plan.description}</Text> : null}
                <View style={[styles.billingBadge, { backgroundColor: colors.selected }]}>
                  <Feather name={plan.is_recurring ? 'repeat' : 'credit-card'} size={16} color={SUBSCRIPTION_GREEN} />
                  <Text style={[styles.billingBadgeText, { color: colors.text }]}>
                    {plan.is_recurring ? `Recurring billing every ${period}` : 'One-time purchase'}
                  </Text>
                </View>
                {hasFreeTrial ? (
                  <Text style={[styles.trialText, { color: colors.primary }]}>
                    {plan.trial_days}-day trial available for this account; eligibility is confirmed by the backend at checkout.
                  </Text>
                ) : null}
                {plan.is_recurring ? (
                  <Text style={[styles.terms, { color: colors.textSecondary }]}>
                    The recurring subscription has a maximum term of {plan.expiry_years} years.
                  </Text>
                ) : null}

                <View style={styles.formSection}>
                  <Text style={[styles.sectionTitle, { color: colors.text }]}>Billing details</Text>
                  <BillingField
                    label="Invoice email"
                    value={billing.billing_email}
                    onChangeText={value => updateBilling('billing_email', value)}
                    placeholder="you@example.com"
                    keyboardType="email-address"
                    autoCapitalize="none"
                  />

                  <View style={styles.field}>
                    <Text style={[styles.fieldLabel, { color: colors.text }]}>Billing state / place of supply</Text>
                    <TouchableOpacity
                      onPress={() => setIsStatePickerOpen(true)}
                      style={[styles.stateButton, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}
                      accessibilityRole="button"
                      accessibilityLabel={selectedState ? `${selectedState.code}, ${selectedState.name}` : 'Select billing state'}
                    >
                      <Text style={[styles.stateText, { color: selectedState ? colors.text : colors.textTertiary }]}>
                        {selectedState ? `${selectedState.code} — ${selectedState.name}` : 'Select a state or territory'}
                      </Text>
                      <Feather name="chevron-down" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                  </View>

                  <TouchableOpacity
                    onPress={toggleGSTRegistration}
                    style={styles.checkRow}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: billing.gst_registered }}
                  >
                    <View style={[styles.checkbox, { borderColor: billing.gst_registered ? SUBSCRIPTION_GREEN : colors.border, backgroundColor: billing.gst_registered ? SUBSCRIPTION_GREEN : 'transparent' }]}>
                      {billing.gst_registered ? <Feather name="check" size={15} color={SUBSCRIPTION_BLACK} /> : null}
                    </View>
                    <Text style={[styles.checkLabel, { color: colors.text }]}>I have a GST number</Text>
                  </TouchableOpacity>

                  {billing.gst_registered ? (
                    <View style={styles.gstFields}>
                      <BillingField
                        label="Company / legal name"
                        value={billing.gst_company_name}
                        onChangeText={value => updateBilling('gst_company_name', value)}
                        placeholder="Registered company name"
                      />
                      <BillingField
                        label="GSTIN"
                        value={billing.gstin}
                        onChangeText={value => updateBilling('gstin', value.toUpperCase())}
                        placeholder="15-character GSTIN"
                        autoCapitalize="characters"
                      />
                      <BillingField
                        label="Registered billing address"
                        value={billing.billing_address}
                        onChangeText={value => updateBilling('billing_address', value)}
                        placeholder="Business address"
                        multiline
                      />
                      <BillingField
                        label="PIN code"
                        value={billing.billing_postal_code}
                        onChangeText={value => updateBilling('billing_postal_code', value)}
                        placeholder="6-digit PIN code"
                        keyboardType="number-pad"
                      />
                      {confirmationText ? (
                        <TouchableOpacity
                          onPress={() => updateBilling('gst_declaration_accepted', !billing.gst_declaration_accepted)}
                          style={styles.checkRow}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: billing.gst_declaration_accepted }}
                        >
                          <View style={[styles.checkbox, { borderColor: billing.gst_declaration_accepted ? SUBSCRIPTION_GREEN : colors.border, backgroundColor: billing.gst_declaration_accepted ? SUBSCRIPTION_GREEN : 'transparent' }]}>
                            {billing.gst_declaration_accepted ? <Feather name="check" size={15} color={SUBSCRIPTION_BLACK} /> : null}
                          </View>
                          <Text style={[styles.declarationText, { color: colors.textSecondary }]}>{confirmationText}</Text>
                        </TouchableOpacity>
                      ) : (
                        <View style={styles.inlineError}>
                          <Feather name="alert-circle" size={17} color="#DC2626" />
                          <Text style={styles.inlineErrorText}>{confirmationError || 'GST declaration is loading.'}</Text>
                          <TouchableOpacity onPress={() => void loadData()}><Text style={[styles.retry, { color: colors.primary }]}>Retry</Text></TouchableOpacity>
                        </View>
                      )}
                    </View>
                  ) : null}
                </View>

                <View style={[styles.summary, { backgroundColor: colors.surfaceRaised }]}>
                  {taxPreview ? (
                    <>
                      <SummaryRow label="Taxable value" value={formatCurrency(taxPreview.tax.taxable_amount, taxPreview.currency)} />
                      {taxRows.map(row => <SummaryRow key={row.label} label={row.label} value={formatCurrency(row.amount, taxPreview.currency)} />)}
                      <View style={[styles.summaryDivider, { backgroundColor: colors.border }]} />
                      <SummaryRow label="Total due" value={formatCurrency(taxPreview.tax.total, taxPreview.currency)} total />
                    </>
                  ) : (
                    <>
                      {previewLoading ? <View style={styles.previewStatus}><RunningLoader size={20} /><Text style={[styles.muted, { color: colors.textSecondary }]}>Calculating tax breakdown…</Text></View> : null}
                      <SummaryRow label="Total due" value={formatCurrency(pricing.amount, pricing.currency)} total />
                      <Text style={[styles.muted, { color: colors.textSecondary }]}>
                        {billingReady ? 'The tax breakdown will appear after the backend validates your billing details.' : 'Enter your invoice email and select your billing state to see the tax breakdown.'}
                      </Text>
                    </>
                  )}
                </View>

                <Text style={[styles.terms, { color: colors.textSecondary }]}>
                  The listed plan price is the total payable amount. Tax components are split by the backend based on your place of supply.
                </Text>
                {taxPreview?.gst_validation_notice && billing.gst_registered ? (
                  <Text style={[styles.validationNotice, { color: colors.textSecondary }]}>{taxPreview.gst_validation_notice}</Text>
                ) : null}
                {previewError || checkoutError ? (
                  <View style={styles.inlineError}>
                    <Feather name="alert-circle" size={17} color="#DC2626" />
                    <Text style={styles.inlineErrorText}>{checkoutError || previewError}</Text>
                  </View>
                ) : null}

                <TouchableOpacity
                  disabled={!billingReady || busy || purchaseBlocked || !states.length || Boolean(error) || loading}
                  onPress={() => void handleContinue()}
                  style={[styles.primaryButton, { backgroundColor: SUBSCRIPTION_GREEN, opacity: !billingReady || busy || purchaseBlocked || !states.length || Boolean(error) || loading ? 0.55 : 1 }]}
                  accessibilityRole="button"
                >
                  {busy ? <RunningLoader size={19} fillColor={SUBSCRIPTION_BLACK} /> : (
                    <>
                      <Text style={[styles.primaryText, { color: SUBSCRIPTION_BLACK }]}>Continue to Razorpay</Text>
                      <Feather name="arrow-right" size={18} color={SUBSCRIPTION_BLACK} />
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </>
          ) : (
            <View style={[styles.emptyCard, surface]}>
              <Text style={[styles.muted, { color: colors.textSecondary }]}>The selected checkout option is unavailable.</Text>
              <TouchableOpacity onPress={handleClose}><Text style={[styles.retry, { color: colors.primary }]}>Back to plans</Text></TouchableOpacity>
            </View>
          )}
        </ScrollView>
      )}

      <Modal
        visible={isStatePickerOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setIsStatePickerOpen(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setIsStatePickerOpen(false)} accessibilityLabel="Close state selector" />
          <View style={[styles.stateSheet, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <View style={styles.stateSheetHeader}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>Choose billing state</Text>
              <TouchableOpacity onPress={() => setIsStatePickerOpen(false)} accessibilityRole="button" accessibilityLabel="Close">
                <Feather name="x" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.stateList} keyboardShouldPersistTaps="handled">
              {states.map(state => (
                <TouchableOpacity
                  key={state.code}
                  onPress={() => {
                    updateBilling('billing_state_code', state.code);
                    setIsStatePickerOpen(false);
                  }}
                  style={[styles.stateOption, { borderBottomColor: colors.border }]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: billing.billing_state_code === state.code }}
                >
                  <Text style={[styles.stateOptionText, { color: colors.text }]}>{state.code} — {state.name}</Text>
                  {billing.billing_state_code === state.code ? <Feather name="check" size={18} color={SUBSCRIPTION_GREEN} /> : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function SummaryRow({ label, value, total = false }: { label: string; value: string; total?: boolean }) {
  const { colors } = useTheme();
  return (
    <View style={styles.summaryRow}>
      <Text style={[styles.summaryLabel, total && styles.totalText, { color: total ? colors.text : colors.textSecondary }]}>{label}</Text>
      <Text style={[styles.summaryValue, total && styles.totalText, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 12 },
  backButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1, minWidth: 0 },
  title: { fontSize: 21, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: 16, paddingTop: 8, paddingBottom: 32, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { borderWidth: 1, borderRadius: 20, padding: 18, gap: 14 },
  backToPlans: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', minHeight: 28 },
  backToPlansText: { fontSize: 13, fontWeight: '700' },
  planTitle: { fontSize: 23, fontWeight: '800' },
  planSubtitle: { fontSize: 14, marginTop: -10 },
  description: { fontSize: 13, lineHeight: 19 },
  billingBadge: { minHeight: 42, borderRadius: 12, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  billingBadgeText: { flex: 1, fontSize: 14, fontWeight: '700' },
  trialText: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
  formSection: { gap: 12, marginTop: 3 },
  sectionTitle: { fontSize: 17, fontWeight: '800' },
  field: { gap: 6 },
  fieldLabel: { fontSize: 13, fontWeight: '700' },
  input: { minHeight: 46, borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14 },
  multilineInput: { minHeight: 82 },
  stateButton: { minHeight: 48, borderWidth: 1, borderRadius: 11, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  stateText: { flex: 1, fontSize: 14, lineHeight: 19 },
  checkRow: { minHeight: 40, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkbox: { width: 20, height: 20, borderWidth: 1.5, borderRadius: 4, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  checkLabel: { flex: 1, fontSize: 14, fontWeight: '600', lineHeight: 21 },
  declarationText: { flex: 1, fontSize: 12, lineHeight: 18 },
  gstFields: { gap: 12 },
  summary: { borderRadius: 14, padding: 15, gap: 11 },
  summaryRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  summaryLabel: { flex: 1, fontSize: 14, lineHeight: 20 },
  summaryValue: { maxWidth: '55%', fontSize: 14, lineHeight: 20, textAlign: 'right' },
  totalText: { fontSize: 16, fontWeight: '800' },
  summaryDivider: { height: StyleSheet.hairlineWidth, marginVertical: 1 },
  previewStatus: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  muted: { fontSize: 13, lineHeight: 19 },
  terms: { fontSize: 11, lineHeight: 17 },
  validationNotice: { fontSize: 11, lineHeight: 16 },
  primaryButton: { minHeight: 50, borderRadius: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { fontSize: 14, fontWeight: '800', textAlign: 'center' },
  notice: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  noticeText: { fontSize: 14, lineHeight: 20 },
  retry: { fontSize: 14, fontWeight: '700' },
  inlineError: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  inlineErrorText: { flex: 1, color: '#DC2626', fontSize: 12, lineHeight: 18 },
  emptyCard: { minHeight: 130, borderWidth: 1, borderRadius: 18, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 20 },
  modalRoot: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 20 },
  stateSheet: { width: '100%', maxWidth: 520, maxHeight: '80%', alignSelf: 'center', borderWidth: 1, borderRadius: 18, padding: 16 },
  stateSheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 10 },
  stateList: { flexGrow: 0 },
  stateOption: { minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', gap: 10 },
  stateOptionText: { flex: 1, fontSize: 14, lineHeight: 20 },
});
