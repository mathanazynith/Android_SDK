import { Alert } from '@/components/ThemedAlert';
import { Feather } from '@expo/vector-icons';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { BackHandler, KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import RazorpayCheckout from 'react-native-razorpay';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppInput } from '../../../components/common/AppInput';
import { RunningLoader } from '../../../components/common/RunningLoader';
import { useTabZoomTransitionClose } from '../../../components/navigation/TabZoomTransition';
import { useTheme } from '../../../contexts/ThemeContext';
import { getBackendErrorMessage } from '../../../service/api';
import { useAuth } from '../../../service/auth';
import {
  subscriptionAPI,
  type SubscriptionBillingDetails,
  type SubscriptionCheckoutValidation,
  type SubscriptionGSTState,
  type SubscriptionPlan,
  type SubscriptionPricing,
  type UserSubscription,
} from '../../../src/services/subscriptionApi';

// The backend blocks a new purchase while a mandate is authorized, even
// before its first payment changes the status to active/trialing.
const ACTIVE_STATUSES = new Set(['active', 'trialing', 'authenticated']);
const intervalLabel = (count: number | null | undefined, unit: string | null | undefined) => {
  if (count == null || !unit) return '';
  const normalizedUnit = unit.trim().toLowerCase();
  const interval = Number(count);
  if (!Number.isFinite(interval) || interval <= 0 || !normalizedUnit) return '';
  const label = interval === 1 ? normalizedUnit : `${normalizedUnit}s`;
  return ` / ${interval} ${label}`;
};
const formatDate = (value?: string | null) => value ? new Date(value).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null;
const formatPrice = (price: Pick<SubscriptionPricing, 'amount' | 'currency'>) => {
  const amount = Number(price.amount);
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: price.currency }).format(amount); }
  catch { return `${price.currency} ${amount.toFixed(2)}`; }
};
type CheckoutBillingForm = Pick<SubscriptionBillingDetails,
  'billing_email' | 'billing_state_code' | 'gst_company_name' | 'gstin' | 'billing_address' | 'billing_postal_code'
>;
type CheckoutFieldErrors = Partial<Record<keyof SubscriptionBillingDetails, string>>;
const CHECKOUT_FIELD_NAMES: (keyof SubscriptionBillingDetails)[] = [
  'billing_email',
  'billing_state_code',
  'gst_company_name',
  'gstin',
  'billing_address',
  'billing_postal_code',
  'gst_declaration_accepted',
];
const extractCheckoutFieldErrors = (error: unknown): CheckoutFieldErrors => {
  const rawData = (error as { response?: { data?: unknown } })?.response?.data;
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) return {};
  const data = rawData as Record<string, unknown>;
  const errors: CheckoutFieldErrors = {};
  for (const field of CHECKOUT_FIELD_NAMES) {
    const value = data[field];
    if (value !== undefined) {
      const messages = (Array.isArray(value) ? value : [value])
        .flatMap(message => Array.isArray(message) ? message : [message])
        .filter((message): message is string => typeof message === 'string');
      if (messages.length) errors[field] = messages.join(' ');
    }
  }
  return errors;
};
const firstRouteParam = (value?: string | string[]) => Array.isArray(value) ? value[0] ?? '' : value ?? '';

export default function SubscriptionScreen() {
  const { colors, isDark } = useTheme();
  const closeTransition = useTabZoomTransitionClose();
  const { user } = useAuth();
  const routeParams = useLocalSearchParams<{ feature_key?: string | string[]; return_to?: string | string[] }>();
  const featureKey = firstRouteParam(routeParams.feature_key);
  const returnTo = firstRouteParam(routeParams.return_to);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [current, setCurrent] = useState<UserSubscription | null>(null);
  const [allowImmediateCancellation, setAllowImmediateCancellation] = useState(false);
  const [selectedPricing, setSelectedPricing] = useState<Record<number, number>>({});
  const [selectedCheckout, setSelectedCheckout] = useState<{ plan: SubscriptionPlan; pricing: SubscriptionPricing } | null>(null);
  const [gstStates, setGstStates] = useState<SubscriptionGSTState[]>([]);
  const [gstConfirmationText, setGstConfirmationText] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [billingDetails, setBillingDetails] = useState<CheckoutBillingForm>({
    billing_email: '',
    billing_state_code: '33',
    gst_company_name: '',
    gstin: '',
    billing_address: '',
    billing_postal_code: '',
  });
  const [gstRegistered, setGstRegistered] = useState(false);
  const [gstDeclarationAccepted, setGstDeclarationAccepted] = useState(false);
  const [checkoutValidation, setCheckoutValidation] = useState<SubscriptionCheckoutValidation | null>(null);
  const [checkoutFieldErrors, setCheckoutFieldErrors] = useState<CheckoutFieldErrors>({});
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [validatingCheckout, setValidatingCheckout] = useState(false);
  const [developerAccess, setDeveloperAccess] = useState(false);
  const [trialEligible, setTrialEligible] = useState(true);
  const [statePickerVisible, setStatePickerVisible] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState<number | null>(null);

  const loadData = useCallback(async (showSpinner = true) => {
    if (showSpinner) setLoading(true);
    setError(null);
    setAllowImmediateCancellation(false);
    try {
      const [plansResponse, currentResponse, gstConfirmationResponse, gstStatesResponse, featureAccessResponse] = await Promise.all([
        subscriptionAPI.getPlans(),
        subscriptionAPI.getCurrent(),
        subscriptionAPI.getGSTConfirmation(),
        subscriptionAPI.getGSTStates(),
        featureKey ? subscriptionAPI.checkEntitlement(featureKey) : Promise.resolve(null),
      ]);
      const data = plansResponse.data as SubscriptionPlan[] | { results?: SubscriptionPlan[] };
      const allPlans = Array.isArray(data) ? data : data?.results ?? [];
      const featureAccess = featureAccessResponse?.data;
      const availablePlans = featureAccess && !featureAccess.entitled
        ? featureAccess.available_plans ?? []
        : allPlans;
      const activePlans = availablePlans
        .filter(plan => plan.status === 'active')
        .map(plan => ({ ...plan, pricing: (plan.pricing || []).filter(price => price.is_active), features: (plan.features || []).filter(feature => feature.is_active) }));
      setGstConfirmationText(gstConfirmationResponse.data.gst_confirmation_text);
      setGstStates(Array.isArray(gstStatesResponse.data) ? gstStatesResponse.data : []);
      setPlans(activePlans);
      setSelectedPricing(previous => {
        const next = { ...previous };
        for (const plan of activePlans) {
          if (!plan.pricing.some(price => price.id === next[plan.id])) next[plan.id] = plan.pricing[0]?.id ?? 0;
        }
        return next;
      });
      setCurrent(currentResponse.data.subscription);
      setAllowImmediateCancellation(Boolean(currentResponse.data.allow_immediate_cancellation));
      setDeveloperAccess(currentResponse.data.developer_access === true);
      setTrialEligible(currentResponse.data.trial_eligible !== false);
      setCurrentTime(Date.now());
      const email = currentResponse.data.user_email || user?.email || '';
      setAccountEmail(email);
      setBillingDetails(previous => ({
        ...previous,
        billing_email: email || previous.billing_email,
        billing_state_code: currentResponse.data.subscription?.billing_state_code || previous.billing_state_code || '33',
      }));
    } catch (loadError) {
      setError(getBackendErrorMessage(loadError, 'Unable to load subscription details.'));
    } finally {
      setLoading(false);
    }
  }, [featureKey, user]);

  useFocusEffect(useCallback(() => { void loadData(); }, [loadData]));

  const handleClose = useCallback(() => {
    const close = () => {
      if (router.canGoBack()) router.back();
      else router.replace('/(app)/profile/info');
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

  const currentIsActive = Boolean(current && ACTIVE_STATUSES.has(current.status));
  const canDownloadInvoice = Boolean(
    current
    && current.status.trim().toLowerCase() === 'active'
    && current.payment_status.trim().toLowerCase() === 'paid'
    && current.current_period_end
    && currentTime !== null
    && new Date(current.current_period_end).getTime() > currentTime,
  );
  const currentStatus = current?.status.trim().toLowerCase().replaceAll('_', ' ') ?? '';
  const currentStatusTone = currentStatus === 'pending'
    ? 'pending'
    : currentStatus === 'paid' || current?.payment_status?.trim().toLowerCase() === 'paid'
      ? 'paid'
      : 'default';
  const currentCardTone = currentStatusTone === 'pending'
    ? {
      backgroundColor: isDark ? '#332510' : '#FFF7E6',
      borderColor: isDark ? '#A16207' : '#F59E0B',
      accentColor: isDark ? '#FBBF24' : '#B45309',
      iconBackgroundColor: isDark ? '#4A3412' : '#FEF3C7',
    }
    : currentStatusTone === 'paid'
      ? {
        backgroundColor: isDark ? '#12321F' : '#ECFDF3',
        borderColor: isDark ? '#15803D' : '#22C55E',
        accentColor: isDark ? '#4ADE80' : '#15803D',
        iconBackgroundColor: isDark ? '#19452B' : '#D1FAE5',
      }
      : {
        backgroundColor: colors.surface,
        borderColor: colors.border,
        accentColor: currentIsActive ? colors.primary : colors.textSecondary,
        iconBackgroundColor: colors.selected,
      };

  const openCheckout = (plan: SubscriptionPlan) => {
    if (developerAccess) return;
    if (currentIsActive) {
      Alert.alert('Current plan', 'Cancel your current subscription before selecting another plan.');
      return;
    }
    const pricing = plan.pricing.find(item => item.id === selectedPricing[plan.id]);
    if (!pricing) {
      Alert.alert('Unavailable', 'This plan has no active price at the moment.');
      return;
    }
    setSelectedCheckout({ plan, pricing });
    setGstRegistered(false);
    setGstDeclarationAccepted(false);
    setBillingDetails(previous => ({
      ...previous,
      billing_email: current?.billing_email || accountEmail || previous.billing_email,
      billing_state_code: current?.billing_state_code || previous.billing_state_code || '33',
      gst_company_name: '',
      gstin: '',
      billing_address: '',
      billing_postal_code: '',
    }));
    setCheckoutValidation(null);
    setCheckoutFieldErrors({});
    setCheckoutError(null);
    setStatePickerVisible(false);
  };

  const updateBillingField = (field: keyof CheckoutBillingForm, value: string) => {
    setBillingDetails(previous => ({ ...previous, [field]: value }));
    setCheckoutValidation(null);
    setCheckoutFieldErrors(previous => ({ ...previous, [field]: undefined }));
    setCheckoutError(null);
  };

  const getCheckoutBillingDetails = (): SubscriptionBillingDetails => ({
    billing_email: billingDetails.billing_email.trim(),
    billing_state_code: billingDetails.billing_state_code,
    gst_registered: gstRegistered,
    gst_declaration_accepted: gstRegistered && gstDeclarationAccepted,
    gst_company_name: gstRegistered ? billingDetails.gst_company_name.trim() : '',
    gstin: gstRegistered ? billingDetails.gstin.trim().toUpperCase() : '',
    billing_address: gstRegistered ? billingDetails.billing_address.trim() : '',
    billing_postal_code: gstRegistered ? billingDetails.billing_postal_code.trim() : '',
  });

  const validateCheckout = async () => {
    if (!selectedCheckout) return;
    if (gstRegistered && !gstDeclarationAccepted) {
      setCheckoutFieldErrors({ gst_declaration_accepted: 'Confirm the GSTIN and business details before continuing.' });
      return;
    }
    setValidatingCheckout(true);
    setCheckoutValidation(null);
    setCheckoutFieldErrors({});
    setCheckoutError(null);
    try {
      const response = await subscriptionAPI.validateCheckout(
        selectedCheckout.plan.id,
        selectedCheckout.pricing.id,
        getCheckoutBillingDetails(),
      );
      setCheckoutValidation(response.data);
    } catch (validationError) {
      const fieldErrors = extractCheckoutFieldErrors(validationError);
      setCheckoutFieldErrors(fieldErrors);
      if (!Object.keys(fieldErrors).length) {
        setCheckoutError(getBackendErrorMessage(validationError, 'Unable to validate billing details.'));
      }
    } finally {
      setValidatingCheckout(false);
    }
  };

  const purchase = async (plan: SubscriptionPlan, pricingId: number, billing: SubscriptionBillingDetails) => {
    if (currentIsActive) {
      Alert.alert('Current plan', 'Cancel your current subscription before selecting another plan.');
      return;
    }
    setBusy(true);
    try {
      const created = (await subscriptionAPI.create(plan.id, pricingId, billing)).data;
      const recurringSubscriptionId = created.checkout.mode === 'subscription'
        ? created.checkout.subscription_id || created.checkout.subscription?.id
        : undefined;
      if (created.checkout.mode === 'subscription' && !recurringSubscriptionId) {
        throw new Error('The backend did not return a Razorpay subscription ID.');
      }
      const price = plan.pricing.find(item => item.id === pricingId);
      const prefill = {
        name: user?.username || '',
        email: billing.billing_email || user?.email || '',
        contact: user?.phone_number || '',
      };
      const common = {
        key: created.razorpay_key_id,
        name: 'ZYRun',
        description: `${plan.name} subscription`,
        prefill,
        theme: { color: '#22C55E' },
      };
      const checkoutResult = created.checkout.mode === 'payment'
        ? await RazorpayCheckout.open({
            ...common,
            currency: created.checkout.order.currency || price?.currency,
            amount: String(created.checkout.order.amount),
            order_id: created.checkout.order.id,
          })
        : await RazorpayCheckout.open({
            ...common,
            subscription_id: recurringSubscriptionId!,
          });

      const signature = checkoutResult.razorpay_signature;
      const paymentId = checkoutResult.razorpay_payment_id;
      if (!signature || !paymentId) throw new Error('Checkout did not return the payment verification details.');
      if (created.checkout.mode === 'payment') {
        await subscriptionAPI.verify({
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
      await loadData(false);
      setSelectedCheckout(null);
      setCheckoutValidation(null);
      let accessCheckError: unknown = null;
      if (featureKey && returnTo.startsWith('/') && !returnTo.startsWith('//')) {
        try {
          const access = await subscriptionAPI.checkEntitlement(featureKey);
          if (access.data.entitled) {
            router.replace(returnTo as Href);
            return;
          }
        } catch (entitlementError) {
          accessCheckError = entitlementError;
        }
      }
      Alert.alert(
        'Payment verified',
        accessCheckError
          ? `Your subscription status has been updated, but access could not be confirmed: ${getBackendErrorMessage(accessCheckError, 'Please try again.')}`
          : 'Your subscription status has been updated.',
      );
    } catch (purchaseError) {
      await loadData(false);
      const checkoutError = purchaseError as { code?: number | string; description?: string; reason?: string; message?: string };
      const errorText = [checkoutError?.description, checkoutError?.reason, checkoutError?.message]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      const wasCancelled = String(checkoutError?.code) === '2'
        || /cancel(?:led|ed)?|user closed|user exited/.test(errorText);

      if (wasCancelled) {
        Alert.alert('Payment canceled', 'You haven’t been charged. You can try again whenever you’re ready.');
      } else {
        Alert.alert('Payment failed', getBackendErrorMessage(purchaseError, 'Payment could not be completed. Please try again.'));
      }
    } finally {
      setBusy(false);
    }
  };

  const continueToPayment = () => {
    if (!selectedCheckout || !checkoutValidation) return;
    void purchase(selectedCheckout.plan, selectedCheckout.pricing.id, getCheckoutBillingDetails());
  };

  const cancelCurrentBeforeSwitch = () => {
    if (!current) return;
    Alert.alert(
      'Cancel current plan first?',
      'Your current access remains active until the end of the billing period. You can choose a new plan after cancellation is scheduled.',
      [
        { text: 'Keep plan', style: 'cancel' },
        { text: 'Schedule cancellation', onPress: () => { void submitCancellation(false); } },
      ],
    );
  };

  const submitCancellation = async (immediate: boolean) => {
    if (!current) return;
    setBusy(true);
    try {
      const response = immediate
        ? await subscriptionAPI.cancelImmediately(current.id)
        : await subscriptionAPI.cancel(current.id);
      await loadData(false);
      const cancelledNow = immediate || response.data.subscription.status.toLowerCase() === 'cancelled';
      Alert.alert(
        cancelledNow ? 'Subscription cancelled' : 'Cancellation scheduled',
        cancelledNow
          ? 'Your subscription has been cancelled now. Completed payments are not refunded.'
          : 'Your subscription remains active until the end of its current billing period or trial.',
      );
    } catch (cancelError) {
      Alert.alert('Could not cancel', getBackendErrorMessage(cancelError, 'Please try again.'));
    } finally {
      setBusy(false);
    }
  };

  const confirmImmediateCancellation = () => {
    Alert.alert(
      'TEST ONLY: Cancel immediately?',
      'This ends your subscription now instead of at the end of your billing period or trial. Completed payments are not refunded, and this action cannot be undone.',
      [
        { text: 'Keep plan', style: 'cancel' },
        {
          text: 'Cancel immediately',
          style: 'destructive',
          onPress: () => { void submitCancellation(true); },
        },
      ],
    );
  };

  const cancelSubscription = () => {
    if (!current || current.cancel_at_period_end) return;
    Alert.alert(
      'Cancel subscription?',
      'Choose when you want the cancellation to take effect.',
      [
        { text: 'Keep plan', style: 'cancel' },
        {
          text: 'At period end',
          onPress: () => { void submitCancellation(false); },
        },
        ...(allowImmediateCancellation
          ? [{
              text: 'Cancel immediately',
              style: 'destructive' as const,
              onPress: confirmImmediateCancellation,
            }]
          : []),
      ],
    );
  };

  const downloadInvoice = async () => {
    setBusy(true);
    try { await subscriptionAPI.downloadInvoice(); }
    catch (invoiceError) { Alert.alert('Invoice unavailable', getBackendErrorMessage(invoiceError, 'Unable to download the invoice.')); }
    finally { setBusy(false); }
  };

  const surface = { backgroundColor: colors.surface, borderColor: colors.border };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={[styles.safeArea, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={handleClose} style={[styles.backButton, { backgroundColor: colors.surfaceRaised }]} accessibilityRole="button" accessibilityLabel="Go back">
          <Feather name="chevron-left" size={24} color={colors.text} />
        </TouchableOpacity>
        <View style={styles.headerCopy}>
          <Text style={[styles.title, { color: colors.text }]}>Subscription</Text>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Plans and billing for your account</Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <RunningLoader size={64} label="Loading plans..." />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void loadData()} tintColor={colors.primary} />}>
          {error ? (
            <View style={[styles.notice, surface]}>
              <Feather name="alert-circle" size={20} color="#F59E0B" />
              <Text style={[styles.noticeText, { color: colors.text }]}>{error}</Text>
              <TouchableOpacity onPress={() => void loadData()}><Text style={[styles.retry, { color: colors.primary }]}>Retry</Text></TouchableOpacity>
            </View>
          ) : null}

          {current ? (
            <View style={[styles.currentCard, { backgroundColor: currentCardTone.backgroundColor, borderColor: currentCardTone.borderColor }]}>
              <View style={styles.currentHeading}>
                <View style={[styles.currentIcon, { backgroundColor: currentCardTone.iconBackgroundColor }]}><Feather name="award" size={20} color={currentCardTone.accentColor} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>YOUR SUBSCRIPTION</Text>
              <Text style={[styles.planTitle, { color: colors.text }]}>{current.plan_name_snapshot || plans.find(plan => plan.id === current.plan)?.name || 'Previous plan'}</Text>
                </View>
                <Text style={[styles.status, { color: currentCardTone.accentColor, backgroundColor: currentCardTone.iconBackgroundColor }]}>{current.status.replaceAll('_', ' ')}</Text>
              </View>
              <Text style={[styles.currentPrice, { color: colors.text }]}>{formatPrice({ amount: current.amount, currency: current.currency })}<Text style={[styles.period, { color: colors.textSecondary }]}>{intervalLabel(current.billing_interval, current.billing_interval_unit)}</Text></Text>
              {current.trial_ends_at ? <Text style={[styles.meta, { color: colors.textSecondary }]}>Trial ends {formatDate(current.trial_ends_at)}</Text> : null}
              {current.next_billing_at ? <Text style={[styles.meta, { color: colors.textSecondary }]}>Next billing {formatDate(current.next_billing_at)}</Text> : null}
              {current.current_period_end ? <Text style={[styles.meta, { color: colors.textSecondary }]}>Access through {formatDate(current.current_period_end)}</Text> : null}
              {current.cancel_at_period_end ? <Text style={[styles.meta, { color: colors.textSecondary }]}>{current.provider_cancel_scheduled_at
                ? 'Cancellation was submitted to the payment provider and can no longer be reversed.'
                : 'Cancellation is scheduled for the end of this period. Access remains active until then.'}</Text> : null}
              <View style={styles.actionRow}>
                {currentIsActive && current.status !== 'paused' ? <TouchableOpacity disabled={busy || current.cancel_at_period_end} style={[styles.secondaryButton, styles.equalAction, { borderColor: '#EF4444', opacity: current.cancel_at_period_end ? 0.6 : 1 }]} onPress={cancelSubscription}><Text style={[styles.secondaryText, { color: '#DC2626' }]}>{current.cancel_at_period_end ? 'Cancellation scheduled' : 'Cancel Plan'}</Text></TouchableOpacity> : null}
                {currentIsActive && current.status !== 'paused' && allowImmediateCancellation ? <TouchableOpacity disabled={busy} style={[styles.secondaryButton, styles.equalAction, { borderColor: '#EF4444', opacity: busy ? 0.6 : 1 }]} onPress={confirmImmediateCancellation}><Text style={[styles.secondaryText, { color: '#DC2626' }]}>Cancel immediately (test)</Text></TouchableOpacity> : null}
                {canDownloadInvoice ? <TouchableOpacity disabled={busy} style={[styles.secondaryButton, styles.equalAction, { borderColor: colors.primary }]} onPress={() => void downloadInvoice()}><Feather name="download" size={15} color={colors.primary} /><Text style={[styles.secondaryText, { color: colors.text }]}>Invoice PDF</Text></TouchableOpacity> : null}
              </View>
            </View>
          ) : null}

          {developerAccess ? (
            <View style={[styles.notice, surface]}>
              <Feather name="check-circle" size={20} color={colors.primary} />
              <Text style={[styles.noticeText, { color: colors.text }]}>Developer access is enabled for your account. A subscription is not required.</Text>
            </View>
          ) : null}
          {!trialEligible && !developerAccess ? (
            <View style={[styles.notice, surface]}>
              <Feather name="info" size={20} color={colors.primary} />
              <Text style={[styles.noticeText, { color: colors.text }]}>Your free trial has already been used. New subscriptions start with paid billing and no additional trial.</Text>
            </View>
          ) : null}
          {!developerAccess ? <>
            <View style={styles.sectionHeading}>
              <Text style={[styles.sectionTitle, { color: colors.text }]}>{currentIsActive ? 'Available plans' : 'Choose your plan'}</Text>
              <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>Plans and prices are loaded from ZYRun. Recurring billing is determined by each plan.</Text>
            </View>
            {plans.length === 0 && !error ? <View style={[styles.emptyCard, surface]}><Feather name="package" size={26} color={colors.textTertiary} /><Text style={[styles.emptyTitle, { color: colors.text }]}>No plans available</Text><Text style={[styles.muted, { color: colors.textSecondary }]}>Please check back later.</Text></View> : null}
          </> : null}
          {!developerAccess ? plans.map(plan => {
            const pricing = plan.pricing;
            const selected = pricing.find(item => item.id === selectedPricing[plan.id]);
            const hasMultiplePrices = pricing.length > 1;
            const isCurrentPlan = Boolean(current && current.plan === plan.id);
            const canStartTrial = trialEligible && plan.trial_days > 0;
            return (
              <View key={plan.id} style={[styles.planCard, surface]}>
                <View style={styles.planTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.planTitle, { color: colors.text }]}>{plan.name}</Text>
                    {!!plan.description && <Text style={[styles.description, { color: colors.textSecondary }]}>{plan.description}</Text>}
                  </View>
                  {canStartTrial ? <Text style={[styles.trialPill, { color: colors.primary, backgroundColor: colors.selected }]}>{plan.trial_days} day trial</Text> : null}
                </View>
                {selected ? <Text style={[styles.price, { color: colors.text }]}>{formatPrice(selected)}<Text style={[styles.period, { color: colors.textSecondary }]}>{intervalLabel(selected.billing_interval, selected.billing_interval_unit)}</Text></Text> : <Text style={[styles.meta, { color: colors.textSecondary }]}>Pricing unavailable</Text>}

                {hasMultiplePrices ? <View style={styles.priceOptions}>{pricing.map(item => {
                  const active = selectedPricing[plan.id] === item.id;
                  return <TouchableOpacity key={item.id} onPress={() => setSelectedPricing(old => ({ ...old, [plan.id]: item.id }))} style={[styles.priceOption, { borderColor: active ? colors.primary : colors.border, backgroundColor: active ? colors.selected : colors.surfaceRaised }]} accessibilityRole="radio" accessibilityState={{ selected: active }}>
                    <Text style={[styles.priceOptionText, { color: colors.text }]}>{formatPrice(item)}</Text>
                    <Text style={[styles.priceOptionSub, { color: colors.textSecondary }]}>{intervalLabel(item.billing_interval, item.billing_interval_unit)}</Text>
                  </TouchableOpacity>;
                })}</View> : null}

                {plan.features.length ? <View style={styles.features}>{plan.features.map(feature => <View key={feature.id} style={styles.featureRow}><Feather name="check-circle" size={15} color={colors.primary} /><Text style={[styles.featureText, { color: colors.textSecondary }]}>{feature.text}</Text></View>)}</View> : null}
                {plan.is_recurring
                  ? <Text style={[styles.terms, { color: colors.textTertiary }]}>{canStartTrial
                      ? `This recurring plan starts with a ${plan.trial_days}-day trial. Checkout will ask you to authorize future recurring payments; the first debit is scheduled after the trial.`
                      : 'This plan renews automatically at the displayed interval. Checkout will ask you to authorize recurring payments.'} The subscription ends after up to {plan.expiry_years || 30} years.</Text>
                  : <Text style={[styles.terms, { color: colors.textTertiary }]}>This plan is charged once at checkout.</Text>}
                {isCurrentPlan ? (
                  <TouchableOpacity disabled style={[styles.primaryButton, { backgroundColor: colors.surfaceRaised, opacity: 0.7 }]}>
                    <Text style={[styles.primaryText, { color: colors.textSecondary }]}>Current subscription plan</Text>
                  </TouchableOpacity>
                ) : currentIsActive ? (
                  <TouchableOpacity disabled={busy || Boolean(current?.cancel_at_period_end)} onPress={cancelCurrentBeforeSwitch} style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy || current?.cancel_at_period_end ? 0.55 : 1 }]}>
                    <Text style={[styles.primaryText, { color: colors.primaryText }]}>{current?.cancel_at_period_end ? 'Cancellation scheduled' : 'Cancel current plan to switch'}</Text>
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity disabled={!selected || busy} onPress={() => openCheckout(plan)} style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: !selected || busy ? 0.55 : 1 }]}>
                    {busy ? <RunningLoader size={18} fillColor={colors.primaryText} /> : <><Text style={[styles.primaryText, { color: colors.primaryText }]}>{canStartTrial ? `Start ${plan.trial_days}-day free trial` : plan.is_recurring ? 'Subscribe' : 'Buy plan'}</Text><Feather name="arrow-up-right" size={18} color={colors.primaryText} /></>}
                  </TouchableOpacity>
                )}
              </View>
            );
          }) : null}
        </ScrollView>
      )}
      <Modal
        visible={Boolean(selectedCheckout)}
        animationType="slide"
        onRequestClose={() => {
          setSelectedCheckout(null);
          setStatePickerVisible(false);
        }}
      >
        <SafeAreaView edges={['top', 'left', 'right']} style={[styles.checkoutSafeArea, { backgroundColor: colors.background }]}>
          <KeyboardAvoidingView style={styles.checkoutKeyboard} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <View style={styles.checkoutHeader}>
              {statePickerVisible ? (
                <TouchableOpacity onPress={() => setStatePickerVisible(false)} style={[styles.backButton, { backgroundColor: colors.surfaceRaised }]} accessibilityRole="button" accessibilityLabel="Back to billing details">
                  <Feather name="chevron-left" size={24} color={colors.text} />
                </TouchableOpacity>
              ) : null}
              <View style={styles.checkoutHeaderCopy}>
                <Text style={[styles.title, { color: colors.text }]}>{statePickerVisible ? 'Select state' : 'Billing details'}</Text>
                <Text style={[styles.subtitle, { color: colors.textSecondary }]}>{selectedCheckout?.plan.name || 'Subscription checkout'}</Text>
              </View>
              <TouchableOpacity
                onPress={() => {
                  setSelectedCheckout(null);
                  setStatePickerVisible(false);
                }}
                style={[styles.backButton, { backgroundColor: colors.surfaceRaised }]}
                accessibilityRole="button"
                accessibilityLabel="Close checkout"
              >
                <Feather name="x" size={21} color={colors.text} />
              </TouchableOpacity>
            </View>
            {statePickerVisible ? (
              <ScrollView contentContainerStyle={styles.stateOptions}>
                {gstStates.map(state => (
                  <TouchableOpacity
                    key={state.code}
                    onPress={() => {
                      updateBillingField('billing_state_code', state.code);
                      setStatePickerVisible(false);
                    }}
                    style={[styles.stateOption, { borderColor: colors.border, backgroundColor: colors.surface }]}
                  >
                    <Text style={[styles.stateOptionText, { color: colors.text }]}>{state.name}</Text>
                    <Text style={[styles.meta, { color: colors.textSecondary }]}>{state.code}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.checkoutContent}>
                {selectedCheckout ? (
                  <View style={[styles.checkoutSummary, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                    <Text style={[styles.planTitle, { color: colors.text }]}>{selectedCheckout.plan.name}</Text>
                    <Text style={[styles.currentPrice, { color: colors.text }]}>{formatPrice(selectedCheckout.pricing)}<Text style={[styles.period, { color: colors.textSecondary }]}>{intervalLabel(selectedCheckout.pricing.billing_interval, selectedCheckout.pricing.billing_interval_unit)}</Text></Text>
                    {selectedCheckout.plan.trial_days > 0 && trialEligible ? <Text style={[styles.meta, { color: colors.textSecondary }]}>{selectedCheckout.plan.trial_days}-day free trial; recurring billing begins after the trial.</Text> : null}
                  </View>
                ) : null}

                <AppInput
                  label="Billing email"
                  value={billingDetails.billing_email}
                  onChangeText={value => updateBillingField('billing_email', value)}
                  placeholder="name@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  error={checkoutFieldErrors.billing_email}
                />

                <TouchableOpacity
                  onPress={() => {
                    setGstRegistered(value => !value);
                    setGstDeclarationAccepted(false);
                    setCheckoutValidation(null);
                    setCheckoutFieldErrors({});
                    setCheckoutError(null);
                  }}
                  style={styles.checkboxRow}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: gstRegistered }}
                >
                  <View style={[styles.checkbox, { borderColor: gstRegistered ? colors.primary : colors.border, backgroundColor: gstRegistered ? colors.primary : colors.surface }]}>
                    {gstRegistered ? <Feather name="check" size={15} color={colors.primaryText} /> : null}
                  </View>
                  <Text style={[styles.checkboxLabel, { color: colors.text }]}>I am purchasing as a GST-registered business</Text>
                </TouchableOpacity>

                {gstRegistered ? (
                  <View style={styles.gstFields}>
                    <AppInput
                      label="Business / company name"
                      value={billingDetails.gst_company_name}
                      onChangeText={value => updateBillingField('gst_company_name', value)}
                      error={checkoutFieldErrors.gst_company_name}
                    />
                    <AppInput
                      label="GSTIN"
                      value={billingDetails.gstin}
                      onChangeText={value => updateBillingField('gstin', value.toUpperCase())}
                      autoCapitalize="characters"
                      autoCorrect={false}
                      error={checkoutFieldErrors.gstin}
                    />
                    <AppInput
                      label="Billing address"
                      value={billingDetails.billing_address}
                      onChangeText={value => updateBillingField('billing_address', value)}
                      multiline
                      numberOfLines={3}
                      error={checkoutFieldErrors.billing_address}
                    />
                    <TouchableOpacity
                      onPress={() => setStatePickerVisible(true)}
                      style={[styles.stateSelector, { borderColor: checkoutFieldErrors.billing_state_code ? '#EF4444' : colors.border, backgroundColor: colors.surface }]}
                    >
                      <View>
                        <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Billing state</Text>
                        <Text style={[styles.stateOptionText, { color: colors.text }]}>{gstStates.find(state => state.code === billingDetails.billing_state_code)?.name || 'Select state'}</Text>
                      </View>
                      <Feather name="chevron-down" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                    {checkoutFieldErrors.billing_state_code ? <Text style={styles.fieldError}>{checkoutFieldErrors.billing_state_code}</Text> : null}
                    <AppInput
                      label="Postal / PIN code"
                      value={billingDetails.billing_postal_code}
                      onChangeText={value => updateBillingField('billing_postal_code', value)}
                      keyboardType="number-pad"
                      error={checkoutFieldErrors.billing_postal_code}
                    />
                    {gstConfirmationText ? <Text style={[styles.gstConfirmation, { color: colors.textSecondary }]}>{gstConfirmationText}</Text> : null}
                    <TouchableOpacity
                      onPress={() => {
                        setGstDeclarationAccepted(value => !value);
                        setCheckoutValidation(null);
                        setCheckoutFieldErrors(previous => ({ ...previous, gst_declaration_accepted: undefined }));
                      }}
                      style={styles.checkboxRow}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: gstDeclarationAccepted }}
                    >
                      <View style={[styles.checkbox, { borderColor: gstDeclarationAccepted ? colors.primary : colors.border, backgroundColor: gstDeclarationAccepted ? colors.primary : colors.surface }]}>
                        {gstDeclarationAccepted ? <Feather name="check" size={15} color={colors.primaryText} /> : null}
                      </View>
                      <Text style={[styles.checkboxLabel, { color: colors.text }]}>I confirm that the GSTIN and business details are correct.</Text>
                    </TouchableOpacity>
                    {checkoutFieldErrors.gst_declaration_accepted ? <Text style={styles.fieldError}>{checkoutFieldErrors.gst_declaration_accepted}</Text> : null}
                  </View>
                ) : null}

                {checkoutError ? <Text style={styles.checkoutError}>{checkoutError}</Text> : null}
                {checkoutValidation ? (
                  <View style={[styles.taxSummary, { borderColor: colors.border, backgroundColor: colors.surface }]}>
                    <Text style={[styles.sectionTitle, { color: colors.text }]}>Tax summary</Text>
                    <Text style={[styles.taxLine, { color: colors.textSecondary }]}>Taxable value: {checkoutValidation.currency} {checkoutValidation.tax.taxable_amount}</Text>
                    {checkoutValidation.tax.tax_type === 'inter_state'
                      ? <Text style={[styles.taxLine, { color: colors.textSecondary }]}>IGST (included): {checkoutValidation.currency} {checkoutValidation.tax.igst}</Text>
                      : <>
                          <Text style={[styles.taxLine, { color: colors.textSecondary }]}>CGST (included): {checkoutValidation.currency} {checkoutValidation.tax.cgst}</Text>
                          <Text style={[styles.taxLine, { color: colors.textSecondary }]}>SGST (included): {checkoutValidation.currency} {checkoutValidation.tax.sgst}</Text>
                        </>}
                    <Text style={[styles.taxTotal, { color: colors.text }]}>{selectedCheckout?.plan.trial_days && trialEligible ? 'Recurring charge after trial' : 'Total due'}: {checkoutValidation.currency} {checkoutValidation.tax.total}</Text>
                    <Text style={[styles.meta, { color: colors.textSecondary }]}>GST is included in the listed plan price; Razorpay will not add tax to the displayed amount.</Text>
                    {checkoutValidation.gst_validation_notice ? <Text style={[styles.meta, { color: colors.textSecondary }]}>{checkoutValidation.gst_validation_notice}</Text> : null}
                  </View>
                ) : null}

                {checkoutValidation ? (
                  <TouchableOpacity disabled={busy} onPress={continueToPayment} style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: busy ? 0.6 : 1 }]}>
                    {busy ? <RunningLoader size={18} fillColor={colors.primaryText} /> : <><Text style={[styles.primaryText, { color: colors.primaryText }]}>Continue to Razorpay</Text><Feather name="arrow-up-right" size={18} color={colors.primaryText} /></>}
                  </TouchableOpacity>
                ) : (
                  <TouchableOpacity disabled={validatingCheckout || busy} onPress={() => void validateCheckout()} style={[styles.primaryButton, { backgroundColor: colors.primary, opacity: validatingCheckout || busy ? 0.6 : 1 }]}>
                    {validatingCheckout ? <RunningLoader size={18} fillColor={colors.primaryText} /> : <Text style={[styles.primaryText, { color: colors.primaryText }]}>Validate billing details</Text>}
                  </TouchableOpacity>
                )}
              </ScrollView>
            )}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
      {busy ? <View pointerEvents="none" style={styles.busyOverlay}><RunningLoader size={64} label="Processing payment..." /></View> : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 12 },
  backButton: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerCopy: { flex: 1 },
  title: { fontSize: 21, fontWeight: '800' },
  subtitle: { fontSize: 12, marginTop: 2 },
  content: { padding: 16, paddingTop: 8, paddingBottom: 32, gap: 14 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  muted: { fontSize: 13, lineHeight: 19 },
  notice: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  noticeText: { fontSize: 14, lineHeight: 20 },
  retry: { fontSize: 14, fontWeight: '700' },
  currentCard: { borderWidth: 2, borderRadius: 20, padding: 17, gap: 8, shadowColor: '#0F172A', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.1, shadowRadius: 7, elevation: 3 },
  currentHeading: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  currentIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  eyebrow: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  status: { textTransform: 'capitalize', fontSize: 12, fontWeight: '800', overflow: 'hidden', borderRadius: 99, paddingHorizontal: 10, paddingVertical: 6 },
  currentPrice: { fontSize: 24, fontWeight: '800', marginTop: 5 },
  period: { fontSize: 14, fontWeight: '500' },
  meta: { fontSize: 12, lineHeight: 17 },
  actionRow: { flexDirection: 'row', gap: 8, marginTop: 7 },
  equalAction: { flex: 1 },
  secondaryButton: { minHeight: 39, borderRadius: 12, borderWidth: 1, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  secondaryText: { fontSize: 12, fontWeight: '700' },
  sectionHeading: { gap: 3, marginTop: 3 },
  sectionTitle: { fontSize: 18, fontWeight: '800' },
  sectionSubtitle: { fontSize: 12 },
  emptyCard: { minHeight: 150, borderWidth: 1, borderRadius: 18, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 20 },
  emptyTitle: { fontSize: 16, fontWeight: '700' },
  planCard: { borderWidth: 1, borderRadius: 20, padding: 16, gap: 12 },
  planTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  planTitle: { fontSize: 18, fontWeight: '800' },
  description: { fontSize: 13, lineHeight: 19, marginTop: 4 },
  trialPill: { borderRadius: 99, paddingHorizontal: 9, paddingVertical: 6, fontSize: 10, overflow: 'hidden', fontWeight: '800' },
  price: { fontSize: 28, fontWeight: '800' },
  priceOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  priceOption: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 12, paddingHorizontal: 11, paddingVertical: 9 },
  priceOptionText: { fontSize: 14, fontWeight: '700' },
  priceOptionSub: { fontSize: 11, marginTop: 2 },
  features: { gap: 7 },
  featureRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  featureText: { flex: 1, fontSize: 12, lineHeight: 17 },
  terms: { fontSize: 10, lineHeight: 15 },
  primaryButton: { minHeight: 48, paddingHorizontal: 14, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  primaryText: { fontSize: 13, fontWeight: '800' },
  checkoutSafeArea: { flex: 1 },
  checkoutKeyboard: { flex: 1 },
  checkoutHeader: { minHeight: 72, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#D1D5DB' },
  checkoutHeaderCopy: { flex: 1 },
  checkoutContent: { padding: 18, paddingBottom: 36, gap: 16 },
  checkoutSummary: { borderWidth: 1, borderRadius: 16, padding: 15, gap: 7 },
  checkboxRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, paddingVertical: 3 },
  checkbox: { width: 21, height: 21, borderWidth: 1.5, borderRadius: 5, alignItems: 'center', justifyContent: 'center' },
  checkboxLabel: { flex: 1, fontSize: 13, lineHeight: 19 },
  gstFields: { gap: 14 },
  fieldLabel: { fontSize: 11, marginBottom: 3 },
  stateSelector: { minHeight: 56, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stateOptions: { padding: 16, gap: 9 },
  stateOption: { minHeight: 52, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stateOptionText: { fontSize: 14, fontWeight: '600' },
  gstConfirmation: { fontSize: 12, lineHeight: 18 },
  fieldError: { color: '#DC2626', fontSize: 12, marginTop: -8 },
  checkoutError: { color: '#DC2626', fontSize: 13, lineHeight: 19 },
  taxSummary: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 7 },
  taxLine: { fontSize: 12, lineHeight: 17 },
  taxTotal: { fontSize: 14, fontWeight: '800', marginTop: 3 },
  busyOverlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.16)' },
});
