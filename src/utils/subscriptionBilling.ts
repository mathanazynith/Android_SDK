import type { SubscriptionBillingDetails } from '../services/subscriptionApi';

/** Normalize checkout data and ensure unregistered GST details are never sent. */
export const normalizeSubscriptionBilling = (
  billing: SubscriptionBillingDetails,
): SubscriptionBillingDetails => {
  const gstRegistered = billing.gst_registered;

  return {
    ...billing,
    billing_email: billing.billing_email.trim(),
    gst_registered: gstRegistered,
    gst_declaration_accepted: gstRegistered && billing.gst_declaration_accepted,
    gst_company_name: gstRegistered ? billing.gst_company_name.trim() : '',
    gstin: gstRegistered ? billing.gstin.trim().toUpperCase() : '',
    billing_address: gstRegistered ? billing.billing_address.trim() : '',
    billing_postal_code: gstRegistered ? billing.billing_postal_code.trim() : '',
  };
};
