import type { CompanyProfile, Ledger, Product } from '../../types/api';
import { describeGstin, gstinError } from '../../utils/gstin';
import { hsnProblem } from '../catalogue/productFormRules';
import type { InvoiceFormItem } from './types';

export type GstPreflightCheck = {
  key: string;
  label: string;
  status: 'ready' | 'warning' | 'error';
  detail: string;
};

export function buildGstPreflight(input: {
  voucherType: 'sales' | 'purchase';
  company: CompanyProfile | null;
  ledger: Ledger | undefined;
  placeOfSupply: string | null;
  supplierInvoiceNumber: string;
  items: InvoiceFormItem[];
  products: Product[];
}): GstPreflightCheck[] {
  const companyGstin = input.company?.gst?.trim() ?? '';
  const ledgerGstin = input.ledger?.gst?.trim() ?? '';
  const companyError = companyGstin ? gstinError(companyGstin) : 'not set';
  const ledgerError = ledgerGstin ? gstinError(ledgerGstin) : null;
  const registeredBuyer = Boolean(ledgerGstin && !ledgerError);
  const codes = input.items
    .filter((item) => item.productId)
    .map((item) => input.products.find((product) => product.id === Number(item.productId))?.hsn_sac?.trim() ?? '');
  const missingCodes = codes.filter((code) => !code).length;
  const invalidCodes = codes.filter((code) => code && hsnProblem(code)).length;
  const rates = input.items
    .filter((item) => item.productId)
    .map((item) => input.products.find((product) => product.id === Number(item.productId))?.gst_rate ?? 0);
  const invalidRates = rates.filter((rate) => !Number.isFinite(Number(rate)) || Number(rate) < 0 || Number(rate) > 100).length;

  return [
    {
      key: 'company-gstin',
      label: 'Your GST registration',
      status: companyError ? 'warning' : 'ready',
      detail: companyError ? 'Company GSTIN is missing or invalid. Check Company Settings before GST filing.' : 'Company GSTIN format and checksum look valid.',
    },
    {
      key: 'counterparty-gstin',
      label: input.voucherType === 'sales' ? 'Customer GSTIN' : 'Supplier GSTIN',
      status: ledgerError ? 'error' : !input.ledger ? 'warning' : input.voucherType === 'sales' && !registeredBuyer ? 'warning' : 'ready',
      detail: ledgerError
        ? 'The entered GSTIN is invalid. Correct it on the customer or supplier ledger.'
        : !input.ledger
          ? 'Select a customer or supplier to check this document.'
          : input.voucherType === 'sales' && !registeredBuyer
            ? 'No GSTIN is set. This can be a valid B2C sale; confirm the buyer type and place of supply.'
            : 'Counterparty details are ready for this invoice type.',
    },
    {
      key: 'place-of-supply',
      label: 'Place of supply',
      status: input.voucherType === 'purchase' || !companyGstin || input.placeOfSupply ? 'ready' : 'warning',
      detail: input.voucherType === 'purchase'
        ? 'Purchase tax treatment uses the supplier details on the bill.'
        : !companyGstin || input.placeOfSupply
          ? 'Place of supply is available for the tax calculation.'
          : 'Choose or verify the state of supply; it determines CGST/SGST versus IGST.',
    },
    {
      key: 'hsn-tax',
      label: 'Line HSN/SAC and GST rates',
      status: invalidRates > 0 ? 'error' : missingCodes > 0 || invalidCodes > 0 ? 'warning' : 'ready',
      detail: invalidRates > 0
        ? `${invalidRates} selected product(s) have a GST rate outside 0–100%. Fix the catalogue rate.`
        : missingCodes + invalidCodes > 0
          ? `${missingCodes} missing and ${invalidCodes} invalid HSN/SAC code(s). Review these before filing.`
          : 'Selected product codes and GST rates pass basic format checks.',
    },
    ...(input.voucherType === 'purchase' ? [{
      key: 'supplier-reference',
      label: 'Supplier invoice reference',
      status: input.supplierInvoiceNumber.trim() ? 'ready' as const : 'warning' as const,
      detail: input.supplierInvoiceNumber.trim()
        ? 'Supplier invoice number is entered.'
        : 'Add the supplier invoice number so this purchase can be matched during GST reconciliation.',
    }] : []),
  ];
}
