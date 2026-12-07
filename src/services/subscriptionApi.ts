import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import api, { API_BASE_URL } from '../../service/api';
import { storage } from '../../service/storage';

export type SubscriptionPricing = {
  id: number;
  plan: number;
  amount: string | number;
  currency: string;
  billing_interval: number;
  billing_interval_unit: 'month' | 'year' | string;
  is_active: boolean;
  razorpay_plan_id: string | null;
  created_at: string;
  updated_at: string;
};

export type SubscriptionFeature = {
  id: number;
  plan: number;
  text: string;
  display_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type SubscriptionPlan = {
  id: number;
  name: string;
  slug: string;
  description: string;
  trial_days: number;
  billing_interval: number;
  billing_interval_unit: string;
  duration_months: number;
  cancellation_allowed: boolean;
  is_recurring: boolean;
  status: string;
  pricing: SubscriptionPricing[];
  features: SubscriptionFeature[];
  expiry_years?: number;
  created_at: string;
  updated_at: string;
};

export type UserSubscription = {
  id: number;
  plan: number;
  pricing: number | null;
  status: string;
  payment_status: string;
  amount: string | number;
  currency: string;
  billing_interval: number;
  billing_interval_unit: string;
  trial_days: number;
  is_recurring: boolean;
  auto_renew: boolean;
  cancel_at_period_end: boolean;
  provider_cancel_scheduled_at: string | null;
  plan_name_snapshot: string;
  plan_slug_snapshot: string;
  billing_email: string;
  gst_registered: boolean;
  gst_company_name: string;
  gstin: string;
  billing_address: string;
  billing_state_code: string;
  billing_postal_code: string;
  started_at: string | null;
  trial_started_at: string | null;
  trial_ends_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  next_billing_at: string | null;
  cancelled_at: string | null;
  razorpay_customer_id: string | null;
  razorpay_subscription_id: string | null;
  razorpay_plan_id: string | null;
  razorpay_payment_id: string | null;
  razorpay_order_id: string | null;
  razorpay_signature: string | null;
  payment_method: string | null;
  paid_at: string | null;
  trial_reminder_sent_at: string | null;
  billing_reminder_sent_at: string | null;
  payment_failed_at: string | null;
  invoice_sent_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SubscriptionBillingDetails = {
  billing_email: string;
  billing_state_code: string;
  gst_registered: boolean;
  gst_declaration_accepted: boolean;
  gst_company_name: string;
  gstin: string;
  billing_address: string;
  billing_postal_code: string;
};

export type SubscriptionGSTState = {
  code: string;
  name: string;
};

export type SubscriptionCheckoutValidation = {
  gst_validation: 'format_only' | string;
  gst_validation_notice: string;
  plan_name: string;
  currency: string;
  tax: {
    tax_type: string;
    taxable_amount: string;
    igst: string;
    cgst: string;
    sgst: string;
    total: string;
  };
};

export type SubscriptionFeatureEntitlement = {
  feature_key: string;
  feature_configured: boolean;
  entitled: boolean;
  paywall: boolean;
  available_plans: SubscriptionPlan[];
};

export type CurrentSubscriptionResponse = {
  subscription: UserSubscription | null;
  developer_access?: boolean;
  trial_eligible?: boolean;
  user_email?: string;
  allow_immediate_cancellation?: boolean;
};

export type SubscriptionCheckout =
  | { mode: 'payment'; order: { id: string; amount: number; currency: string } }
  | { mode: 'subscription'; subscription_id: string; subscription?: { id: string } }
  | { mode: 'subscription'; subscription: { id: string }; subscription_id?: string };

export type CreateSubscriptionResponse = {
  subscription: UserSubscription;
  checkout: SubscriptionCheckout;
  razorpay_key_id: string;
};

export const subscriptionAPI = {
  getPlans: () => api.get<SubscriptionPlan[]>('/subscriptions/plans/'),
  getCurrent: () => api.get<CurrentSubscriptionResponse>('/subscriptions/current-subscription-plan/'),
  getGSTConfirmation: () => api.get<{ gst_confirmation_text: string }>('/subscriptions/gst-confirmation/'),
  getGSTStates: () => api.get<SubscriptionGSTState[]>('/subscriptions/gst-states/'),
  validateCheckout: (planId: number, pricingId: number, billingDetails: SubscriptionBillingDetails) =>
    api.post<SubscriptionCheckoutValidation>('/subscriptions/checkout/validate/', {
      plan_id: planId,
      pricing_id: pricingId,
      ...billingDetails,
    }),
  checkEntitlement: (featureKey: string) =>
    api.get<SubscriptionFeatureEntitlement>('/subscriptions/entitlements/check/', {
      params: { feature_key: featureKey },
    }),
  create: (planId: number, pricingId: number, billingDetails: SubscriptionBillingDetails) =>
    api.post<CreateSubscriptionResponse>('/subscriptions/create/', {
      plan_id: planId,
      pricing_id: pricingId,
      ...billingDetails,
    }),
  verify: (payload:
    | { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }
    | { razorpay_subscription_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
    api.post<{ subscription: UserSubscription }>('/subscriptions/verify/', payload),
  cancel: (id: number) => api.post<{ subscription: UserSubscription }>(`/subscriptions/${id}/cancel/`),
  cancelImmediately: (id: number) =>
    api.post<{ subscription: UserSubscription }>(`/subscriptions/${id}/cancel-immediately/`),
  downloadInvoice: async () => {
    const token = await storage.getItem(storage.KEYS.ACCESS_TOKEN);
    const directory = FileSystem.cacheDirectory;
    if (!directory) throw new Error('File storage is unavailable on this device.');
    const result = await FileSystem.downloadAsync(
      `${API_BASE_URL}/subscriptions/invoice-demo/`,
      `${directory}zyrun-invoice-${Date.now()}.pdf`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (result.status < 200 || result.status >= 300) {
      await FileSystem.deleteAsync(result.uri, { idempotent: true });
      throw new Error('Could not download the invoice.');
    }
    if (!(await Sharing.isAvailableAsync())) throw new Error('File sharing is unavailable on this device.');
    await Sharing.shareAsync(result.uri, { mimeType: 'application/pdf', dialogTitle: 'Subscription invoice' });
  },
};
