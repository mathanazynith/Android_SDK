import { describe, expect, it } from 'vitest';
import type { SubscriptionBillingDetails } from '../services/subscriptionApi';
import { normalizeSubscriptionBilling } from './subscriptionBilling';

const billing: SubscriptionBillingDetails = {
  billing_email: '  runner@example.com  ',
  billing_state_code: '33',
  gst_registered: false,
  gst_declaration_accepted: true,
  gst_company_name: ' Example Running Co ',
  gstin: '  33ABCDE1234F1Z5  ',
  billing_address: '  1 Main Street  ',
  billing_postal_code: ' 600001 ',
};

describe('normalizeSubscriptionBilling', () => {
  it('omits stale GST values when GST registration is unchecked', () => {
    expect(normalizeSubscriptionBilling(billing)).toEqual({
      billing_email: 'runner@example.com',
      billing_state_code: '33',
      gst_registered: false,
      gst_declaration_accepted: false,
      gst_company_name: '',
      gstin: '',
      billing_address: '',
      billing_postal_code: '',
    });
  });

  it('normalizes and preserves GST details when GST registration is checked', () => {
    expect(normalizeSubscriptionBilling({
      ...billing,
      gst_registered: true,
      gst_declaration_accepted: true,
    })).toEqual({
      billing_email: 'runner@example.com',
      billing_state_code: '33',
      gst_registered: true,
      gst_declaration_accepted: true,
      gst_company_name: 'Example Running Co',
      gstin: '33ABCDE1234F1Z5',
      billing_address: '1 Main Street',
      billing_postal_code: '600001',
    });
  });
});
