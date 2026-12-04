import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import api, { API_BASE_URL } from '../../service/api';
import { storage } from '../../service/storage';
import { normalizeSubscriptionBilling } from '../utils/subscriptionBilling';

export type SubscriptionPricing = {
  id: number;
  plan: number;
  amount: string | number;
  currency: string;
  billing_interval: number;
  billing_interval_unit: 'month' | 'year' | string;
  billing_interval_label?: string;
  is_active: boolean;
  razorpay_plan_id: string | null;
  created_at: string;
  updated_at: string;
};

export type SubscriptionFeature = {
  id: number;
  plan: number;
  text: string;
  feature_key: string;
  paywall: boolean;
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
  billing_interval_label?: string;
  duration_months: number;
  expiry_years: number;
  cancellation_allowed: boolean;
  is_recurring: boolean;
  status: string;
  display_order: number;
  pricing: SubscriptionPricing[];
  features: SubscriptionFeature[];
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
  billing_email: string;
  gst_registered: boolean;
  gst_company_name: string;
  gstin: string;
  billing_address: string;
  billing_state_code: string;
  billing_postal_code: string;
  currency: string;
  billing_interval: number;
  billing_interval_unit: string;
  duration_months: number;
  trial_days: number;
  is_recurring: boolean;
  auto_renew: boolean;
  cancel_at_period_end: boolean;
  provider_cancel_scheduled_at: string | null;
  plan_name_snapshot: string;
  plan_slug_snapshot: string;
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

export type SubscriptionCheckout =
  | { mode: 'payment'; order: { id: string; amount: number; currency: string } }
  | { mode: 'subscription'; subscription_id: string; subscription?: { id: string } }
  | { mode: 'subscription'; subscription: { id: string }; subscription_id?: string };

export type CreateSubscriptionResponse = {
  subscription: UserSubscription;
  checkout: SubscriptionCheckout;
  razorpay_key_id: string;
};

export type SubscriptionPlanListResponse =
  | SubscriptionPlan[]
  | { results?: SubscriptionPlan[] };

export type SubscriptionCurrentResponse = {
  subscription: UserSubscription | null;
  developer_access: boolean;
  trial_eligible: boolean;
  user_email: string;
  allow_immediate_cancellation: boolean;
};

export type GSTState = {
  code: string;
  name: string;
};

export type SubscriptionBillingDetails = {
  billing_email: string;
  gst_registered: boolean;
  gst_declaration_accepted: boolean;
  gst_company_name: string;
  gstin: string;
  billing_address: string;
  billing_state_code: string;
  billing_postal_code: string;
};

export type SubscriptionCheckoutValidation = {
  gst_validation: 'format_only' | string;
  gst_validation_notice: string;
  plan_name: string;
  currency: string;
  tax: {
    taxable_amount: string;
    cgst: string;
    sgst: string;
    igst: string;
    tax_type: 'intra_state' | 'inter_state' | string;
    total: string;
  };
};

export const isSubscriptionPurchaseBlocked = (
  subscription: Pick<UserSubscription, 'status'> | null | undefined,
) => Boolean(
  subscription && ['active', 'trialing', 'authenticated'].includes(subscription.status),
);

export const subscriptionAPI = {
  getPlans: () => api.get<SubscriptionPlanListResponse>('/subscriptions/plans/'),
  getCurrent: () => api.get<SubscriptionCurrentResponse>('/subscriptions/current-subscription-plan/'),
  getGSTStates: () => api.get<GSTState[]>('/subscriptions/gst-states/'),
  getGSTConfirmation: () =>
    api.get<{ gst_confirmation_text: string }>('/subscriptions/gst-confirmation/'),
  validateCheckout: (
    planId: number,
    pricingId: number,
    billing: SubscriptionBillingDetails,
  ) =>
    api.post<SubscriptionCheckoutValidation>('/subscriptions/checkout/validate/', {
      plan_id: planId,
      pricing_id: pricingId,
      ...normalizeSubscriptionBilling(billing),
    }),
  create: (
    planId: number,
    pricingId: number,
    billing: SubscriptionBillingDetails,
  ) =>
    api.post<CreateSubscriptionResponse>('/subscriptions/create/', {
      plan_id: planId,
      pricing_id: pricingId,
      ...normalizeSubscriptionBilling(billing),
    }),
  verify: (payload: {
    razorpay_subscription_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) =>
    api.post<{ subscription: UserSubscription }>('/subscriptions/verify/', payload),
  verifyOneTime: (payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) =>
    api.post<{ subscription: UserSubscription }>('/subscriptions/verify-one-time/', payload),
  cancel: (id: number) => api.post<{ subscription: UserSubscription }>(`/subscriptions/${id}/cancel/`),
  resume: (id: number) => api.post<{ subscription: UserSubscription }>(`/subscriptions/${id}/resume/`),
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
