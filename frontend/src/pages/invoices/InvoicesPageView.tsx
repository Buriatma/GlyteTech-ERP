import { useEffect, useRef, useState } from 'react';
import { invoiceToastMessage } from '../../utils/invoiceToast';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Boxes, ChevronDown, ChevronUp, GripVertical, Lock, Plus, Trash2 } from 'lucide-react';
import api, { getApiErrorCode, getApiErrorMessage } from '../../api/client';
import type { CompanyAccount, CompanyProfile, DiscountMode, Invoice, InvoiceCreate, Ledger, LedgerAddress, Payment, PaymentCreate, Product, DeliveryChallanConversionDraft, Quotation, QuotationConversionDraft, QuotationFields } from '../../types/api';
import InvoicePreview from '../../components/InvoicePreview';
import QuotationPreview from '../../components/QuotationPreview';
import ScanBar, { type ScanOutcome, type ScanResolution } from '../../components/ScanBar';
import StatusToasts from '../../components/StatusToasts';
import ProductCombobox from '../../components/ProductCombobox';
import LedgerCombobox from '../../components/LedgerCombobox';
import TaxInclusiveToggle from '../../components/TaxInclusiveToggle';
import formatCurrency, { plural } from '../../utils/formatting';
import { computeInvoiceTotals, computeLineTotal, gstHeads, priceColumnLabel, priceIncludesGstExample, type InvoiceTotalLine } from '../../utils/invoiceTotals';
import { tcsLabel } from '../../utils/tcs';
import { toIsoDate } from '../../utils/dateRanges';
import { formatInvoiceTaxBreakdown, isInterstateSupply } from '../../utils/invoiceTax';
import { isInterstatePlaceOfSupply, resolvePlaceOfSupply, stalePlaceOfSupplyWarning, type PlaceOfSupplyChoice } from '../../utils/gstStates';
import PlaceOfSupplyField from '../../components/PlaceOfSupplyField';
import { createDueDateFormState, formatInvoiceDateLabel, resolveDueDate, type DueDateMode } from '../../utils/invoiceDueDate.ts';
import { readInvoiceComposerPrefs, updateInvoiceComposerPrefs } from '../../utils/invoiceComposerPrefs.ts';
import { useFY } from '../../context/FYContext';
import FYDateWarning from '../../components/FYDateWarning';
import { useShortcuts } from '../../context/ShortcutsContext';
import { fetchInvoiceById, fetchInvoiceComposerData, fetchLedgerAddresses, fetchTcsSections } from '../../features/invoices/api';
import { EMPTY_TCS_FORM, buildTcsPayload, effectiveTcsRate, findTcsSection, reconcileTcsSection, tcsFormForCopy, tcsFormFromDocument, tcsFormOnBuyerChange, tcsTotalsInput, type TcsFormState } from './tcsForm';
import { editingInvoiceTitle } from './editingTitle';
import { lineNeedsSerials, unserialedProductIds } from './serialLines';
import TcsFields from './components/TcsFields';
import ComposerTotals from './components/ComposerTotals';
import { BILL_DISCOUNT_ID, billDiscountHint, copiedDiscountValue, copiedDocumentNote, oldDocumentNote } from './composerTotalsText';
import { createQuotation, fetchConversionDraft, fetchQuotationById, updateQuotation } from '../../features/quotations/api';
import { quotationQueryKeys } from '../../features/quotations/queryKeys';
import { convertDeliveryChallan, fetchChallanConversionDraft } from '../../features/deliveryChallans/api';
import { deliveryChallanQueryKeys } from '../../features/deliveryChallans/queryKeys';
import { hasComposerDocumentParam, isFirstRun, showBillTypeRow, voucherTypeOptions } from '../../utils/getStarted';
import { challanQuantityNotes, challanReferenceText, readChallanAlreadyInvoiced } from '../../utils/challanConversion';
import {
  composerDocumentName,
  conversionDateDefaults,
  conversionDraftToFormItems,
  conversionLineShortfalls,
  conversionPayload,
  defaultValidUntil,
  formItemToQuotationLine,
  isQuotationVoucher,
  isSaleLikeVoucher,
  quotationToFormItems,
  type ComposerVoucherType,
} from '../../utils/quotationDraft';
import { invoiceQueryKeys } from '../../features/invoices/queryKeys';
import { isConcurrencyConflictError } from '../../utils/invoiceDraftStorage';
import { missingQuantity, readStockShortage } from '../../features/invoices/stockShortage';
import { useFirstInvoiceTourStore } from '../../store/useFirstInvoiceTourStore';
import ComposerNextStep from '../../components/ComposerNextStep';
import { BillTypeRow, FirstCustomerBox, FirstItemButton, VoucherTypeSelect } from '../../components/ComposerFirstRun';
import { useCompanyHasInvoice } from '../../features/firstInvoiceTour/useCompanyHasInvoice';
import { FIRST_INVOICE_QUERY_KEY } from '../../features/firstInvoiceTour/tourSteps';
import { useInvoiceComposerStore } from '../../store/useInvoiceComposerStore';
import LedgerQuickCreateModal from './components/LedgerQuickCreateModal';
import ProductQuickCreateModal from './components/ProductQuickCreateModal';
import { countsStockByDefault } from '../catalogue/productFormRules';
import SerialChips from './components/SerialChips';
import SerialPickerModal from './components/SerialPickerModal';
import StockUpdateModal from './components/StockUpdateModal';
import ReceiptModal from '../../components/ReceiptModal';
import RichTextEditor from '../../components/RichTextEditor';
import { counterpartyFor } from './counterparty';
import { COMPOSER_PHONE_DESCRIPTION, billingAsLine, savedDocumentsLabel, savedDocumentsRoute, totalBarLabel } from './composerMobile';
import { FieldError, useFormFieldErrors } from '../../hooks/useFormFieldErrors';
import { createItem, type InvoiceFormItem } from './types';
import { buildGstPreflight } from './gstPreflight';
import { defaultPaymentAccountId } from '../../utils/cashBank';
import {
  billDiscountProblem,
  checkProblem,
  composerSubmitReason,
  discountProblem,
  fieldProblemMessage,
  priceProblem,
  quantityProblem,
  type ComposerProblem,
  type ComposerProblemKind,
  type LineField,
} from './composerProblems';

const LINE_FIELDS: LineField[] = ['product', 'quantity', 'price', 'discount'];

/** A new invoice copied from a document that took its bill discount after GST (#1154). */
type CopiedAfterGst = {
  source: 'quotation' | 'invoice';
  total: number;
  /** Its flat discount was above the subtotal, so the copy's came down to the subtotal. */
  cut: { was: number; now: number } | null;
};

function lineFieldId(field: LineField, itemId: number): string {
  if (field === 'product') return `invoice-product-${itemId}`;
  if (field === 'quantity') return `invoice-quantity-${itemId}`;
  if (field === 'price') return `invoice-price-${itemId}`;
  return `item-disc-value-${itemId}`;
}

/**
 * Publishes the fixed Create invoice bar's rendered height as --composer-bar-height
 * on the page, so the walkthrough card can ride above it. The bar is only fixed
 * below 768px (it is `display: contents` above that), so wider screens read 0.
 */
function useComposerBarHeight(): (element: HTMLElement | null) => void {
  const [bar, setBar] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    if (!bar) return undefined;
    const publish = () => {
      const fixed = window.getComputedStyle(bar).position === 'fixed';
      root.style.setProperty('--composer-bar-height', `${fixed ? bar.getBoundingClientRect().height : 0}px`);
    };
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(publish);
    observer?.observe(bar);
    window.addEventListener('resize', publish);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty('--composer-bar-height');
    };
  }, [bar]);
  return setBar;
}

export default function InvoicesPage({ forcedVoucherType }: { forcedVoucherType?: 'sales' | 'purchase' | 'quotation' | 'proforma' }) {
  const composerBarRef = useComposerBarHeight();
  const { activeFY } = useFY();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  /* First run (#1134): read once at mount, because ?new= is removed from the URL once applied. */
  const [urlPicksDocument] = useState(() => hasComposerDocumentParam(searchParams));
  const [billTypeChanged, setBillTypeChanged] = useState(false);
  const companyHasInvoice = useCompanyHasInvoice();
  const selectedLedgerId = useInvoiceComposerStore((state) => state.selectedLedgerId);
  const setSelectedLedgerId = useInvoiceComposerStore((state) => state.setSelectedLedgerId);
  const openLedgerCreateModal = useInvoiceComposerStore((state) => state.openLedgerCreateModal);
  const openProductCreateModal = useInvoiceComposerStore((state) => state.openProductCreateModal);
  const openProductCreateFromLine = useInvoiceComposerStore((state) => state.openProductCreateFromLine);
  const createdProduct = useInvoiceComposerStore((state) => state.createdProduct);
  const setCreatedProduct = useInvoiceComposerStore((state) => state.setCreatedProduct);
  const openStockUpdateModal = useInvoiceComposerStore((state) => state.openStockUpdateModal);
  const stockShortage = useInvoiceComposerStore((state) => state.stockShortage);
  const setStockShortage = useInvoiceComposerStore((state) => state.setStockShortage);
  const feedbackError = useInvoiceComposerStore((state) => state.feedbackError);
  const feedbackSuccess = useInvoiceComposerStore((state) => state.feedbackSuccess);
  const clearFeedbackError = useInvoiceComposerStore((state) => state.clearFeedbackError);
  const clearFeedbackSuccess = useInvoiceComposerStore((state) => state.clearFeedbackSuccess);
  /* Settings the user picks the same way on most invoices are restored here.
     Read in an initializer rather than an effect so a remembered choice is
     already applied on first paint instead of flipping in after it. */
  const [initialPrefs] = useState(readInvoiceComposerPrefs);
  const [products, setProducts] = useState<Product[]>([]);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [companyAccounts, setCompanyAccounts] = useState<CompanyAccount[]>([]);
  const [voucherType, setVoucherType] = useState<ComposerVoucherType>(() =>
    forcedVoucherType ?? (searchParams.get('type') === 'purchase' ? 'purchase' : 'sales'),
  );
  const isQuote = isQuotationVoucher(voucherType);
  const isSaleLike = isSaleLikeVoucher(voucherType);
  const [showReceiptModal, setShowReceiptModal] = useState(false);
  const [taxInclusive, setTaxInclusive] = useState(initialPrefs.taxInclusive);
  const [applyRoundOff, setApplyRoundOff] = useState(initialPrefs.applyRoundOff);
  const [invoiceDiscountType, setInvoiceDiscountType] = useState<'percentage' | 'net'>(initialPrefs.invoiceDiscountType);
  const [invoiceDiscountValue, setInvoiceDiscountValue] = useState('');
  /* The bill discount comes off before GST on every new document (#1154). A document
     saved before then with a discount after GST keeps that way when edited, unless the
     user switches it (savedAfterGst is the note and its link). */
  const [discountMode, setDiscountMode] = useState<DiscountMode>('before_tax');
  const [savedAfterGst, setSavedAfterGst] = useState(false);
  /** A new invoice copied from a document that took its discount after GST: the source, its total,
      and its flat discount when that was above the subtotal and came down to it (cut). */
  const [copiedAfterGst, setCopiedAfterGst] = useState<CopiedAfterGst | null>(null);
  /** "+ Add discount" was tapped, or the document has a discount: the amount box shows. */
  const [billDiscountOpen, setBillDiscountOpen] = useState(false);
  const billDiscountInputRef = useRef<HTMLInputElement | null>(null);
  const focusBillDiscountRef = useRef(false);
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  /* TCS (#769): section, rate and amount as picked. The rate and amount follow
     the suggestion and the computed value until they are typed over. */
  const [tcsForm, setTcsForm] = useState<TcsFormState>(EMPTY_TCS_FORM);
  /** The document being edited, duplicated or converted already carries TCS, so the block stays even if the company setting is off. */
  const [tcsHadSaved, setTcsHadSaved] = useState(false);
  const [tcsNotice, setTcsNotice] = useState('');
  const [referenceNotes, setReferenceNotes] = useState('');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [paymentReference, setPaymentReference] = useState('');
  const [selectedPaymentAccountId, setSelectedPaymentAccountId] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(toIsoDate(new Date()));
  const [placeOfSupplyChoice, setPlaceOfSupplyChoice] = useState<PlaceOfSupplyChoice | null>(null);
  // What the invoice being edited or duplicated was saved with.
  const [savedPlaceOfSupply, setSavedPlaceOfSupply] = useState<PlaceOfSupplyChoice | null>(null);
  const [dueDateMode, setDueDateMode] = useState<DueDateMode>(initialPrefs.dueDateMode);
  const [dueDate, setDueDate] = useState('');
  const [dueDateDays, setDueDateDays] = useState(initialPrefs.dueDateDays);
  const [items, setItems] = useState<InvoiceFormItem[]>([createItem(1)]);
  const [nextItemId, setNextItemId] = useState(2);
  const [flashItemId, setFlashItemId] = useState<number | null>(null);
  const [pickerItemId, setPickerItemId] = useState<number | null>(null);
  /** Tracked lines a submit attempt found empty, so the block is stated where
   *  the fix is rather than in a toast at the top of the page. */
  const [serialBlockIds, setSerialBlockIds] = useState<number[]>([]);
  const [scanTargetItemId, setScanTargetItemId] = useState<number | null>(null);
  const [editingInvoiceId, setEditingInvoiceId] = useState<number | null>(null);
  const [editingInvoiceStatus, setEditingInvoiceStatus] = useState<string | null>(null);
  const submitAsDraftRef = useRef(false);
  const [editingInvoiceVersion, setEditingInvoiceVersion] = useState<number | null>(null);
  const [editingInvoiceNumber, setEditingInvoiceNumber] = useState<string | null>(null);
  /** Products the invoice being edited billed without serials (#1104). Read only while editing. */
  const [editUnserialedProductIds, setEditUnserialedProductIds] = useState<number[]>([]);
  /** The form follows the backend: on an edit, a product the invoice billed without serials takes none. */
  const unserialedOnEdit = editingInvoiceId ? editUnserialedProductIds : undefined;
  /* Quotation and proforma modes. The voucher select is locked in both of these:
     a saved document's type is fixed, and a conversion can only make a sale. */
  const [editingQuotation, setEditingQuotation] = useState<Quotation | null>(null);
  const [conversion, setConversion] = useState<QuotationConversionDraft | null>(null);
  const [alreadyConverted, setAlreadyConverted] = useState<{ message: string; invoiceNumber: string | null } | null>(null);
  /** The quotation changed after this conversion opened, and the save was refused. */
  const [conversionOutOfDate, setConversionOutOfDate] = useState(false);
  /* Converting a delivery challan is a second conversion, never open together with the first. */
  const [challanConversion, setChallanConversion] = useState<DeliveryChallanConversionDraft | null>(null);
  const [challanAlreadyInvoiced, setChallanAlreadyInvoiced] = useState<{ message: string; invoiceNumber: string | null } | null>(null);
  const [challanConversionOutOfDate, setChallanConversionOutOfDate] = useState(false);
  /** Number of the delivery challan the invoice being edited was made from. */
  const [editingFromChallan, setEditingFromChallan] = useState<string | null>(null);
  const [validUntil, setValidUntil] = useState(() => defaultValidUntil(toIsoDate(new Date())));
  /** Follows the document date until someone sets it by hand. */
  const validUntilEditedRef = useRef(false);
  const [previewQuotation, setPreviewQuotation] = useState<Quotation | null>(null);
  /* The shipping reset below runs after a prefill that changes the ledger, and
     would wipe what the prefill just set. This hands it what to restore. */
  const pendingShippingRef = useRef<{ id: number | null; label: string; address: string } | null>(null);
  /** Everything that is not needed to write an ordinary invoice lives behind
   *  this. It opens itself when a value inside it is actually in use — editing
   *  an invoice that carries a discount must not hide the discount. */
  const [showAdvanced, setShowAdvanced] = useState(initialPrefs.showAdvanced);
  // Shipping address state (sales invoices only)
  const [ledgerAddresses, setLedgerAddresses] = useState<LedgerAddress[]>([]);
  const [shippingSameAsBilling, setShippingSameAsBilling] = useState(true);
  const [selectedShippingAddressId, setSelectedShippingAddressId] = useState<number | null>(null);
  const [newShippingLabel, setNewShippingLabel] = useState('');
  const [newShippingAddress, setNewShippingAddress] = useState('');
  const showCancelled = false;
  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /* The save buttons stay enabled; a click on one marks what is missing.
     The composer scrolls to its first problem itself: serials count too. */
  const fieldErrors = useFormFieldErrors({ revealFirst: false });
  const composerFormRef = useRef<HTMLFormElement>(null);
  const counterparty = counterpartyFor(voucherType);
  const [error, setError] = useState('');
  /* Adding stock from the "not enough stock" notice is the answer to that error,
     so it should not sit beside the confirmation. */
  useEffect(() => {
    if (feedbackSuccess) setError('');
  }, [feedbackSuccess]);
  const [success, setSuccess] = useState('');
  const invoicePage = 1;
  const [invoiceTotal, setInvoiceTotal] = useState(0);
  const invoiceSearch = '';
  const invoicePageSize = 20;
  const financialYearId = activeFY?.id;
  const { registerAction } = useShortcuts();

  /* A scanner fires codes faster than React repaints, and each one has to see
     the lines the one before it produced — otherwise the second handset of a
     burst opens a second line for a product that already has one. These refs
     are the synchronous copy the scan handlers read; every render re-syncs them
     so an edit made with the mouse is never lost. */
  const itemsRef = useRef(items);
  const nextItemIdRef = useRef(nextItemId);
  const scanTargetRef = useRef<number | null>(scanTargetItemId);
  const scanInputRef = useRef<HTMLInputElement>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    itemsRef.current = items;
    nextItemIdRef.current = nextItemId;
  });

  const composerQuery = useQuery({
    queryKey: invoiceQueryKeys.composer(invoicePage, invoicePageSize, invoiceSearch, showCancelled, financialYearId, voucherType),
    queryFn: () =>
      fetchInvoiceComposerData({
        page: invoicePage,
        pageSize: invoicePageSize,
        search: invoiceSearch,
        showCancelled,
        financialYearId,
        voucherType,
      }),
  });

  async function loadInvoicePageData() {
    const res = await composerQuery.refetch();
    if (res.error) {
      throw res.error;
    }
  }

  async function refreshInvoicesAfterMutation() {
    await queryClient.invalidateQueries({
      queryKey: invoiceQueryKeys.all,
      refetchType: 'none',
    });
    await loadInvoicePageData();
  }

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get<CompanyAccount[]>('/company-accounts/');
        if (cancelled) return;
        setCompanyAccounts(res.data);
        // Start on the company's Cash account rather than Unallocated.
        setSelectedPaymentAccountId((current) => current || String(defaultPaymentAccountId(res.data) ?? ''));
      } catch {
        // Keep payment voucher flow usable even when accounts fail to load.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* A real handler, registered where the box lives — note that create_invoice
     and save_invoice are declared in shortcutDefaults with no handler anywhere,
     so those two combos do nothing today. */
  useEffect(() => registerAction('focus_scan', () => scanInputRef.current?.focus()), [registerAction]);

  useEffect(() => () => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
  }, []);

  // A fresh composer starts with nobody chosen, even if the last session left a ledger in the
  // store. Opening a saved invoice or quotation sets its own ledger once it loads.
  useEffect(() => {
    const opensSavedDocument = ['edit', 'duplicate', 'edit_quotation', 'from_quotation', 'from_challan'].some((key) => searchParams.has(key));
    if (!opensSavedDocument) setSelectedLedgerId('');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount only
  }, []);

  useEffect(() => {
    if (!composerQuery.data) {
      return;
    }

    setProducts(composerQuery.data.products);
    setLedgers(composerQuery.data.ledgers);
    setInvoiceTotal(composerQuery.data.invoiceTotal);
    setCompany(composerQuery.data.company);
    // No customer or product is chosen for the user: a pre-picked first ledger could be invoiced unnoticed.
  }, [composerQuery.data]);

  // The dashboard's first customer step uses this sheet too. Consume the
  // request so a refresh or a later visit does not reopen it after saving.
  useEffect(() => {
    if (searchParams.get('add') !== 'customer') return;
    openLedgerCreateModal();
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('add');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams, openLedgerCreateModal]);

  // The dashboard's "Add a product" step: the product goes on Line 1, like the one made from Line 1's button.
  useEffect(() => {
    if (searchParams.get('add') !== 'product') return;
    if (!composerQuery.data) return;
    const firstLine = itemsRef.current[0];
    if (firstLine) openProductCreateFromLine('', firstLine.id);
    else openProductCreateModal();
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('add');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams, composerQuery.data, openProductCreateFromLine, openProductCreateModal]);

  // Fetch ledger addresses when ledger selection changes (for shipping address UI)
  useEffect(() => {
    if (!selectedLedgerId) {
      setLedgerAddresses([]);
      return;
    }
    let cancelled = false;
    fetchLedgerAddresses(Number(selectedLedgerId))
      .then((addrs) => { if (!cancelled) setLedgerAddresses(addrs); })
      .catch(() => { if (!cancelled) setLedgerAddresses([]); });
    return () => { cancelled = true; };
  }, [selectedLedgerId]);

  // Reset shipping selection when ledger changes
  useEffect(() => {
    const pending = pendingShippingRef.current;
    pendingShippingRef.current = null;
    setShippingSameAsBilling(pending === null);
    setSelectedShippingAddressId(pending?.id ?? null);
    setNewShippingLabel(pending?.label ?? '');
    setNewShippingAddress(pending?.address ?? '');
  }, [selectedLedgerId]);

  // Handle ?edit=<id> query param — triggered from invoice feed or any other page
  useEffect(() => {
    const newDoc = searchParams.get('new');
    if (newDoc === 'quotation' || newDoc === 'proforma') return;
    if (
      searchParams.get('edit_quotation') ||
      searchParams.get('from_quotation') ||
      searchParams.get('edit') ||
      searchParams.get('duplicate') ||
      searchParams.get('from_challan')
    ) {
      return;
    }
    if (editingQuotation || editingInvoiceId || conversion) return;
    if (forcedVoucherType) {
      setVoucherType(forcedVoucherType);
      return;
    }
    const typeParam = searchParams.get('type');
    if (typeParam === 'purchase' || typeParam === 'sales') {
      setVoucherType(typeParam);
    }
  }, [forcedVoucherType, searchParams, editingQuotation, editingInvoiceId, conversion]);

  useEffect(() => {
    const editId = searchParams.get('edit');
    if (!editId || editingInvoiceId) return;
    fetchInvoiceById(Number(editId))
      .then(startEditingInvoice)
      .catch(() => setError('Unable to load invoice for editing.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?duplicate=<id> query param — pre-fill create form from existing invoice
  useEffect(() => {
    const duplicateId = searchParams.get('duplicate');
    if (!duplicateId || editingInvoiceId) return;
    fetchInvoiceById(Number(duplicateId))
      .then(startDuplicatingInvoice)
      .catch(() => setError('Unable to load invoice for duplication.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?new=quotation|proforma — start a fresh document of that type
  useEffect(() => {
    const documentType = searchParams.get('new');
    if (documentType !== 'quotation' && documentType !== 'proforma') return;
    changeVoucherType(documentType);
    setSearchParams((prev) => { prev.delete('new'); return prev; }, { replace: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?edit_quotation=<id>
  useEffect(() => {
    const quotationId = searchParams.get('edit_quotation');
    if (!quotationId || editingQuotation) return;
    fetchQuotationById(Number(quotationId))
      .then(startEditingQuotation)
      .catch((err) => setError(getApiErrorMessage(err, 'Unable to load this document for editing.')));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Handle ?from_quotation=<id> — convert it through this same composer
  useEffect(() => {
    const quotationId = searchParams.get('from_quotation');
    if (!quotationId || conversion) return;
    fetchConversionDraft(Number(quotationId))
      .then(startConverting)
      .catch((err) => {
        setError(getApiErrorMessage(err, 'Unable to load this document for conversion.'));
        setSearchParams((prev) => { prev.delete('from_quotation'); return prev; }, { replace: true });
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Refresh ledgers list whenever a party is created inline (e.g. from LedgerCombobox GSTIN lookup)
  useEffect(() => {
    const onLedgerCreated = () => {
      void queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
    };
    window.addEventListener('glyte:ledger-created', onLedgerCreated);
    return () => window.removeEventListener('glyte:ledger-created', onLedgerCreated);
  }, [queryClient]);

  // Handle ?from_challan=<id> — convert a delivery challan through this same composer
  useEffect(() => {
    const challanId = searchParams.get('from_challan');
    if (!challanId || challanConversion) return;
    fetchChallanConversionDraft(Number(challanId))
      .then(startConvertingChallan)
      .catch((err) => {
        /* A stale link or bookmark to a challan that has since been invoiced: say where the
           invoice is, as a save that lost the race does, rather than leave a blank form. */
        const alreadyInvoiced = readChallanAlreadyInvoiced(err);
        if (alreadyInvoiced) {
          setChallanAlreadyInvoiced(alreadyInvoiced);
        } else {
          setError(getApiErrorMessage(err, 'Unable to load this delivery challan for conversion.'));
        }
        setSearchParams((prev) => { prev.delete('from_challan'); return prev; }, { replace: true });
      });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  useEffect(() => {
    if (!composerQuery.error) {
      return;
    }
    setError(getApiErrorMessage(composerQuery.error, 'Unable to load invoice data'));
  }, [composerQuery.error]);

  const activeCurrencyCode = company?.currency_code || 'INR';
  const selectedLedger = ledgers.find((entry) => entry.id === Number(selectedLedgerId));
  const placeOfSupply = resolvePlaceOfSupply(placeOfSupplyChoice, selectedLedgerId, company?.gst, selectedLedger?.gst);
  const placeOfSupplyWarning = stalePlaceOfSupplyWarning(
    savedPlaceOfSupply?.ledgerId === selectedLedgerId ? savedPlaceOfSupply.code : null,
    placeOfSupply,
    selectedLedger?.gst,
  );
  const composerInterstateSupply = voucherType === 'sales' && placeOfSupply
    ? isInterstatePlaceOfSupply(placeOfSupply, company?.gst)
    : isInterstateSupply(company?.gst, selectedLedger?.gst);
  const gstPreflight = !isQuote && (voucherType === 'sales' || voucherType === 'purchase')
    ? buildGstPreflight({
      voucherType,
      company,
      ledger: selectedLedger,
      placeOfSupply,
      supplierInvoiceNumber,
      items,
      products,
    })
    : [];
  const gstPreflightNeedsAttention = gstPreflight.filter((check) => check.status !== 'ready').length;

  const firstItem = items[0];
  const firstProduct = products.find((p) => p.id === Number(firstItem?.productId));
  const firstLineGstExample = priceIncludesGstExample({
    unitPrice: firstItem?.unit_price ? Number(firstItem.unit_price) : (firstProduct?.price || 0),
    gstRate: firstProduct?.gst_rate || 0,
    taxInclusive,
    interstateSupply: composerInterstateSupply,
    format: (value) => formatCurrency(value, activeCurrencyCode),
  });

  const totalLines = items.flatMap((item): InvoiceTotalLine[] => {
    const product = products.find((entry) => entry.id === Number(item.productId));
    if (!product) return [];
    // A quote names no physical units yet; an invoice uses its selected serials.
    const quantity = lineNeedsSerials(item, product, { isQuote, unserialed: unserialedOnEdit }) ? item.serials.length : Number(item.quantity);
    return [{
      quantity,
      unitPrice: item.unit_price ? Number(item.unit_price) : product.price || 0,
      gstRate: product.gst_rate || 0,
      discountType: item.discount_type,
      discountValue: Number(item.discount_value),
    }];
  });
  const tcsVisible = (voucherType === 'sales' || isQuote) && Boolean(company?.enable_tcs || tcsHadSaved);
  const { data: tcsSections } = useQuery({
    queryKey: ['tcs-sections', invoiceDate],
    queryFn: () => fetchTcsSections(invoiceDate),
    enabled: tcsVisible && Boolean(invoiceDate),
    staleTime: 5 * 60 * 1000,
  });
  const tcsSection = tcsVisible ? findTcsSection(tcsForm, tcsSections) : null;
  const tcsInput = tcsSection ? tcsTotalsInput(tcsForm, tcsSection, selectedLedger) : null;
  // A new buyer is suggested their own rate again (PAN or none) unless the rate was typed by hand.
  const previousBuyerRef = useRef(selectedLedger);
  useEffect(() => {
    const previous = previousBuyerRef.current;
    previousBuyerRef.current = selectedLedger;
    if (previous?.id === selectedLedger?.id) return;
    setTcsForm((current) => tcsFormOnBuyerChange(current, tcsSection, previous, selectedLedger));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLedger?.id]);
  const totalsOptions = { taxInclusive, applyRoundOff, interstateSupply: composerInterstateSupply, tcs: tcsInput };
  const typedBillDiscount = { type: invoiceDiscountType, value: Number(invoiceDiscountValue) };
  const totalsAsTyped = computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode, invoiceDiscount: typedBillDiscount });
  /* Before GST the discount comes off the subtotal, so a flat amount can't be more than it.
     A document kept after GST is capped at its total, as it always was. */
  const billSubtotal = totalsAsTyped.subtotal ?? totalsAsTyped.taxableAmount;
  const hasTotalsBlock = voucherType !== 'payment' && voucherType !== 'receipt';
  const billProblem = hasTotalsBlock
    ? billDiscountProblem(invoiceDiscountValue, invoiceDiscountType, discountMode === 'before_tax' ? billSubtotal : Number.POSITIVE_INFINITY)
    : null;
  const billSubtotalText = formatCurrency(billSubtotal, activeCurrencyCode);
  // While the value can't be used, every row is worked out without it, so none goes negative.
  const totals = billProblem
    ? computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode })
    : totalsAsTyped;
  const {
    tcsAmount: tcsPreviewAmount,
    roundOffAmount: roundOffPreviewAmount, total: projectedTotalAmount,
  } = totals;
  const billDiscountShown = discountMode === 'before_tax' ? (totals.billDiscountAmount ?? 0) : totals.invoiceDiscountAmount;
  /* For the notes: this bill both ways, as it now stands. */
  const showsWayNote = savedAfterGst || (copiedAfterGst !== null && discountMode === 'before_tax');
  const afterGstTotal = showsWayNote
    ? computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode: 'after_tax', invoiceDiscount: typedBillDiscount }).total
    : 0;
  const beforeGstTotal = showsWayNote
    ? computeInvoiceTotals(totalLines, { ...totalsOptions, discountMode: 'before_tax', invoiceDiscount: typedBillDiscount }).total
    : 0;

  /* A section chosen for one date may not be in force on another. */
  useEffect(() => {
    if (!tcsSections) return;
    const result = reconcileTcsSection(tcsForm, tcsSections);
    if (result.cleared) {
      setTcsForm(result.form);
      setTcsNotice('That TCS section is not in force on this date, so it was cleared. Choose another if TCS applies.');
    }
  }, [tcsSections, tcsForm]);

  const resolvedDueDate = resolveDueDate({
    mode: dueDateMode,
    invoiceDate,
    exactDate: dueDate,
    daysFromInvoice: dueDateDays,
  });

  /* Which advanced settings this invoice actually uses. It names them on the
     closed row, so the disclosure is worth reading before opening it. */
  const advancedInUse = [
    !isQuote && dueDateMode !== 'none' ? 'due date' : '',
    supplierInvoiceNumber.trim() || referenceNotes.trim() ? 'reference' : '',
    isSaleLike && !shippingSameAsBilling ? 'shipping address' : '',
    applyRoundOff ? 'round off' : '',
  ].filter(Boolean);
  const advancedSummary = advancedInUse.length > 0
    ? `In use: ${advancedInUse.join(' · ')}`
    : isQuote ? 'Reference, shipping address, round off' : 'Due date, reference, shipping address, round off';

  /* Never hide a setting that is in use: an invoice opened for editing can
     carry any of these, and a closed disclosure would put them out of sight
     while they still affect the total. */
  const advancedCount = advancedInUse.length;
  useEffect(() => {
    if (advancedCount > 0) setShowAdvanced(true);
  }, [advancedCount]);

  useEffect(() => {
    if (!billDiscountOpen || !focusBillDiscountRef.current) return;
    focusBillDiscountRef.current = false;
    billDiscountInputRef.current?.focus();
  }, [billDiscountOpen]);

  function addItem() {
    setItems((current) => [...current, createItem(nextItemId)]);
    setNextItemId((current) => current + 1);
  }

  function removeItem(id: number) {
    setItems((current) => {
      if (current.length <= 1) {
        const freshId = nextItemId;
        setNextItemId((n) => n + 1);
        return [createItem(freshId)];
      }
      return current.filter((item) => item.id !== id);
    });
  }

  const [dragHandleItemId, setDragHandleItemId] = useState<number | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  function reorderItem(fromIndex: number, toIndex: number) {
    if (fromIndex === toIndex) return;
    setItems((current) => {
      if (fromIndex < 0 || fromIndex >= current.length || toIndex < 0 || toIndex >= current.length) return current;
      const next = [...current];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }

  function moveItem(index: number, delta: -1 | 1) {
    reorderItem(index, index + delta);
  }

  function updateItem(id: number, key: 'productId' | 'quantity' | 'unit_price' | 'description' | 'discount_type' | 'discount_value', value: string) {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, [key]: value, autoFilled: false } : item)));
  }

  // ---------------------------------------------------------------------------
  // Scanning
  // ---------------------------------------------------------------------------

  function findProduct(productId: number) {
    return products.find((product) => product.id === productId);
  }

  function isTrackedLine(item: InvoiceFormItem) {
    return lineNeedsSerials(item, findProduct(Number(item.productId)), { isQuote, unserialed: unserialedOnEdit });
  }

  function lineQuantity(item: InvoiceFormItem) {
    return isTrackedLine(item) ? item.serials.length : Number(item.quantity);
  }

  /** What is wrong with one field of a line, read from the form state. */
  function lineFieldProblem(item: InvoiceFormItem, field: LineField): ComposerProblemKind | null {
    const product = findProduct(Number(item.productId));
    if (field === 'product') return item.productId ? null : 'product';
    if (field === 'quantity') return isTrackedLine(item) ? null : quantityProblem(item.quantity, Boolean(product?.allow_decimal));
    if (field === 'price') return priceProblem(item.unit_price, product ? Number(product.price) : null);
    return discountProblem(item.discount_value, item.discount_type);
  }

  /** A field's problem once a save was refused for it, for as long as it lasts. */
  function shownLineProblem(item: InvoiceFormItem, field: LineField): ComposerProblemKind | null {
    if (!fieldErrors.errors[lineFieldId(field, item.id)]) return null;
    return lineFieldProblem(item, field) ?? checkProblem(field);
  }

  /* Every reason the last save was refused that still holds, in one list
     (#1100). It is worked out from the state on each render, so fixing a field
     moves the strip on to the next problem, and the strip goes with the last. */
  const submitProblems: ComposerProblem[] = [];
  if (fieldErrors.errors['invoice-ledger']) submitProblems.push({ kind: 'customer' });
  items.forEach((item, index) => {
    LINE_FIELDS.forEach((field) => {
      const kind = shownLineProblem(item, field);
      if (kind) submitProblems.push({ kind, line: index + 1 });
    });
    if (serialBlockIds.includes(item.id) && isTrackedLine(item) && item.serials.length === 0) {
      submitProblems.push({ kind: 'serial', line: index + 1 });
    }
  });
  if (fieldErrors.errors[BILL_DISCOUNT_ID] && billProblem) submitProblems.push({ kind: billProblem, subtotal: billSubtotalText });
  const submitReason = composerSubmitReason(submitProblems, counterparty.noun);

  /**
   * Scrolls to the first problem in page order, clear of the header and the
   * phone's fixed bar (scroll-margin in styles.css). On wider screens a field
   * already in sight is left where it is, so the strip above the button stays
   * in sight too. Only a fine pointer gets focus: on a phone the keyboard would
   * cover the message and the strip. A combobox is only scrolled to, as its
   * list would open over the message.
   */
  function revealFirstProblem() {
    const first = composerFormRef.current?.querySelector<HTMLElement>(
      'input:invalid, select:invalid, textarea:invalid, .serial-line[data-blocked]',
    );
    if (!first) return;
    const phone = window.matchMedia('(max-width: 767px)').matches;
    /* The strip pushed the button down; bring it back before going to the field. */
    if (!phone) composerFormRef.current?.querySelector('.composer-submit > .button--primary')?.scrollIntoView({ block: 'nearest' });
    first.scrollIntoView({ block: phone ? 'center' : 'nearest', behavior: 'smooth' });
    const serialLine = first.classList.contains('serial-line');
    if (serialLine) {
      const lineId = Number(first.closest('.line-item')?.id.replace('invoice-line-', ''));
      if (lineId) flashLine(lineId);
    }
    if (!window.matchMedia('(pointer: fine)').matches) return;
    if (serialLine) {
      first.querySelector<HTMLInputElement>('input[id$="-serial-input"]')?.focus({ preventScroll: true });
    } else if (first.getAttribute('role') !== 'combobox' || first.dataset.focusOnError) {
      first.focus({ preventScroll: true });
    }
  }

  /** Writes to the ref first so the next queued scan reads the new lines. */
  function commitItems(next: InvoiceFormItem[]) {
    itemsRef.current = next;
    setItems(next);
  }

  function takeItemId() {
    const id = nextItemIdRef.current;
    nextItemIdRef.current = id + 1;
    setNextItemId(id + 1);
    return id;
  }

  function setScanTarget(itemId: number) {
    scanTargetRef.current = itemId;
    setScanTargetItemId(itemId);
  }

  function clearSerialBlock(itemId: number) {
    setSerialBlockIds((current) => current.filter((entry) => entry !== itemId));
  }

  /* The line the scan landed on lights up, because the operator is looking at
     the handset in their hand, not at the screen. Dropping the attribute for a
     frame is what lets the same line flash twice in a row — an animation does
     not restart while its selector keeps matching. */
  function flashLine(itemId: number) {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlashItemId(null);
    window.requestAnimationFrame(() => setFlashItemId(itemId));
    flashTimerRef.current = setTimeout(() => setFlashItemId(null), 1200);
  }

  /* A serial can name a product that is not in the composer's catalogue page —
     it loads 500 products, a long catalogue has more. Adopting it keeps the
     combobox label, the tax rate and the line total correct. */
  function adoptProduct(product: Product) {
    setProducts((current) => (current.some((entry) => entry.id === product.id) ? current : [...current, product]));
  }

  function findLineWithSerial(serialNumber: string) {
    const wanted = serialNumber.trim().toUpperCase();
    return itemsRef.current.findIndex((item) => item.serials.some((entry) => entry.trim().toUpperCase() === wanted));
  }

  /**
   * The line a scanned product belongs on: an existing line for it, else the
   * composer's own seeded line if nobody has touched it, else a new one. Taking
   * the seeded line over is what stops a five-phone invoice starting with a
   * stray line of whatever product happened to be first in the catalogue.
   */
  function lineForProduct(product: Product): { item: InvoiceFormItem; index: number; created: boolean } {
    const current = itemsRef.current;
    const existingIndex = current.findIndex((item) => Number(item.productId) === product.id);
    if (existingIndex >= 0) {
      return { item: current[existingIndex], index: existingIndex, created: false };
    }

    const spareIndex = current.findIndex((item) => item.autoFilled && item.serials.length === 0);
    if (spareIndex >= 0) {
      const spare: InvoiceFormItem = {
        ...current[spareIndex],
        productId: String(product.id),
        unit_price: String(product.price),
        quantity: '1',
        serials: [],
        autoFilled: false,
      };
      const next = [...current];
      next[spareIndex] = spare;
      commitItems(next);
      return { item: spare, index: spareIndex, created: true };
    }

    const fresh: InvoiceFormItem = {
      ...createItem(takeItemId(), String(product.id), String(product.price)),
      autoFilled: false,
    };
    commitItems([...current, fresh]);
    return { item: fresh, index: current.length, created: true };
  }

  /* A product made with "Add a product" goes straight onto the invoice, the way a
     new customer is selected: the first line with no product, else the usual
     place a scan would put it. Left to the dropdown, people typed its name
     without picking it and the line stayed empty. */
  function placeCreatedProduct(product: Product) {
    adoptProduct(product);
    const current = itemsRef.current;
    /* Made from a line's own product box ("Create product"): it goes on that line. */
    const requestedLineId = useInvoiceComposerStore.getState().productCreateLineId;
    const requestedIndex = requestedLineId === null ? -1 : current.findIndex((item) => item.id === requestedLineId);
    const emptyIndex = requestedIndex >= 0 ? requestedIndex : current.findIndex((item) => !item.productId);
    let itemId: number;
    if (emptyIndex >= 0) {
      itemId = current[emptyIndex].id;
      commitItems(current.map((item, index) => (index === emptyIndex
        ? { ...item, productId: String(product.id), unit_price: String(product.price), autoFilled: false }
        : item)));
    } else {
      itemId = lineForProduct(product).item.id;
    }
    flashLine(itemId);
  }

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem('job_sheet_invoice_draft');
      if (!raw) return;
      sessionStorage.removeItem('job_sheet_invoice_draft');
      const draft = JSON.parse(raw) as {
        ledgerId?: number | null;
        referenceNotes?: string;
        advancePaid?: number;
        items?: Array<{ product_id?: number | null; name?: string; qty?: number; rate?: number; unit_price?: number }>;
      };
      if (draft.ledgerId) setSelectedLedgerId(String(draft.ledgerId));
      if (draft.referenceNotes) setReferenceNotes(draft.referenceNotes);
      if (draft.advancePaid && draft.advancePaid > 0) {
        setInvoiceDiscountType('net');
        setInvoiceDiscountValue(String(draft.advancePaid));
      }
      const validItems = (draft.items || []).filter((it) => it.product_id);
      if (validItems.length > 0) {
        const next = validItems.map((it, idx) => ({
          ...createItem(idx + 1),
          productId: String(it.product_id),
          quantity: String(it.qty ?? 1),
          unit_price: String(it.unit_price ?? it.rate ?? 0),
        }));
        itemsRef.current = next;
        setItems(next);
        setNextItemId(next.length + 1);
      }
    } catch {
      // Ignore malformed draft
    }
  }, []);

  useEffect(() => {
    if (!createdProduct) return;
    setCreatedProduct(null);
    placeCreatedProduct(createdProduct);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per created product
  }, [createdProduct]);

  function serialTail(serialNumber: string) {
    return serialNumber.length > 4 ? `…${serialNumber.slice(-4)}` : serialNumber;
  }

  function attachSerial(item: InvoiceFormItem, index: number, product: Product, serialNumber: string): ScanOutcome {
    const serials = [...item.serials, serialNumber];
    commitItems(itemsRef.current.map((entry) => (entry.id === item.id ? { ...entry, serials, autoFilled: false } : entry)));
    setScanTarget(item.id);
    clearSerialBlock(item.id);
    flashLine(item.id);
    return {
      status: 'ok',
      message: `${product.name} · ${serialTail(serialNumber)} → Line ${index + 1} (qty ${serials.length})`,
    };
  }

  function addProductUnit(product: Product): ScanOutcome {
    const { item, index, created } = lineForProduct(product);
    const quantity = created ? item.quantity : String(Number(item.quantity || '0') + 1);
    commitItems(itemsRef.current.map((entry) => (entry.id === item.id ? { ...entry, quantity, autoFilled: false } : entry)));
    flashLine(item.id);
    return { status: 'ok', message: `${product.name} → Line ${index + 1} (qty ${quantity})` };
  }

  /** Purchase mode registers into a line, so it needs one: the last tracked
   *  line a scan touched, or the only tracked line there is. */
  function resolveScanTarget() {
    const tracked = itemsRef.current
      .map((item, index) => ({ item, index }))
      .filter((entry) => isTrackedLine(entry.item));
    return tracked.find((entry) => entry.item.id === scanTargetRef.current) ?? tracked[tracked.length - 1] ?? null;
  }

  function handleScanResolution(resolution: ScanResolution): ScanOutcome {
    const purchase = voucherType === 'purchase';

    if (resolution.kind === 'product') {
      adoptProduct(resolution.product);
      if (!resolution.product.track_serials || unserialedOnEdit?.includes(resolution.product.id)) {
        return addProductUnit(resolution.product);
      }
      // A tracked product's own barcode cannot add a unit — a unit is a serial.
      const { item, index } = lineForProduct(resolution.product);
      setScanTarget(item.id);
      flashLine(item.id);
      return { status: 'info', message: `Line ${index + 1} · ${resolution.product.name} — scan each serial now.` };
    }

    if (resolution.kind === 'serial') {
      const serial = resolution.serial;
      const onLine = findLineWithSerial(serial.serial_number);
      if (onLine >= 0) {
        flashLine(itemsRef.current[onLine].id);
        return { status: 'info', message: `Already added to line ${onLine + 1}.` };
      }

      if (purchase) {
        const arrival = serial.purchase_invoice
          ? ` on ${serial.purchase_invoice.invoice_number ?? `#${serial.purchase_invoice.id}`}`
          : '';
        return { status: 'error', message: `Already registered to ${serial.product.name}${arrival}.` };
      }

      if (serial.status === 'sold') {
        const ref = serial.sales_invoice;
        if (!ref) {
          return { status: 'error', message: 'This serial has already been sold.' };
        }
        const label = ref.invoice_number ?? `#${ref.id}`;
        return {
          status: 'error',
          message: `Already sold on ${label} (${formatInvoiceDateLabel(ref.invoice_date)})`,
          link: { to: `/invoices-view?search=${encodeURIComponent(label)}`, label: 'Open invoice' },
        };
      }

      adoptProduct(serial.product);
      const product = findProduct(serial.product_id) ?? serial.product;
      const { item, index } = lineForProduct(product);
      return attachSerial(item, index, product, serial.serial_number);
    }

    if (!purchase) {
      return { status: 'error', message: resolution.detail };
    }

    // Purchase: a code nobody has registered is exactly what should be arriving.
    const onLine = findLineWithSerial(resolution.code);
    if (onLine >= 0) {
      flashLine(itemsRef.current[onLine].id);
      return { status: 'info', message: `Already added to line ${onLine + 1}.` };
    }

    const target = resolveScanTarget();
    if (!target) {
      /* Nothing to register into, so the caret goes where the fix is. The scan
         bar leaves it alone from here — it only reclaims focus when nothing
         else holds it. */
      const firstItem = itemsRef.current[0];
      if (firstItem) {
        document.getElementById(`invoice-product-${firstItem.id}`)?.focus();
      }
      return { status: 'error', message: 'Add a serial-tracked product line first — or scan its product barcode.' };
    }

    const product = findProduct(Number(target.item.productId));
    if (!product) {
      return { status: 'error', message: `Choose a product on line ${target.index + 1} first.` };
    }

    return attachSerial(target.item, target.index, product, resolution.code);
  }

  function setLineSerials(itemId: number, serials: string[]) {
    commitItems(itemsRef.current.map((item) => (item.id === itemId ? { ...item, serials, autoFilled: false } : item)));
    if (serials.length > 0) {
      setScanTarget(itemId);
      clearSerialBlock(itemId);
    }
  }

  function resetInvoiceForm() {
    /* The next invoice starts from the user's standing preferences, not from
       hard defaults — otherwise every remembered setting would be lost the
       moment an invoice is created. Read fresh rather than reusing the value
       from mount, since they may have changed during the session. */
    const prefs = readInvoiceComposerPrefs();
    setShowAdvanced(prefs.showAdvanced);
    setEditingInvoiceId(null);
    setEditingQuotation(null);
    setConversion(null);
    setConversionOutOfDate(false);
    setAlreadyConverted(null);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setChallanAlreadyInvoiced(null);
    setEditingFromChallan(null);
    setValidUntil(defaultValidUntil(toIsoDate(new Date())));
    validUntilEditedRef.current = false;
    pendingShippingRef.current = null;
    setSupplierInvoiceNumber('');
    setReferenceNotes('');
    setTaxInclusive(prefs.taxInclusive);
    setApplyRoundOff(prefs.applyRoundOff);
    setInvoiceDiscountType(prefs.invoiceDiscountType);
    // Per-invoice, never remembered: a carried-over discount would silently
    // reduce the next invoice's total.
    setInvoiceDiscountValue('');
    setDiscountMode('before_tax');
    setSavedAfterGst(false);
    setCopiedAfterGst(null);
    setBillDiscountOpen(false);
    setTcsForm(EMPTY_TCS_FORM);
    setTcsHadSaved(false);
    setTcsNotice('');
    setStockShortage(null);
    setEditingInvoiceStatus(null);
    submitAsDraftRef.current = false;
    setPaymentMode('cash');
    setPaymentReference('');
    setSelectedPaymentAccountId(String(defaultPaymentAccountId(companyAccounts) ?? ''));
    setPaymentAmount('');
    itemsRef.current = [createItem(1)];
    setItems(itemsRef.current);
    setNextItemId(2);
    setSerialBlockIds([]);
    setScanTargetItemId(null);
    scanTargetRef.current = null;
    setPickerItemId(null);
    setInvoiceDate(toIsoDate(new Date()));
    setPlaceOfSupplyChoice(null);
    setSavedPlaceOfSupply(null);
    setDueDateMode(prefs.dueDateMode);
    setDueDate('');
    setDueDateDays(prefs.dueDateDays);
    setShippingSameAsBilling(true);
    setSelectedShippingAddressId(null);
    setNewShippingLabel('');
    setNewShippingAddress('');
  }

  function changeVoucherType(next: ComposerVoucherType) {
    setVoucherType(next);
    if (isQuotationVoucher(next) && !validUntilEditedRef.current) {
      setValidUntil(defaultValidUntil(invoiceDate));
    }
  }

  function changeDocumentDate(next: string) {
    setInvoiceDate(next);
    if (isQuote && !validUntilEditedRef.current) {
      setValidUntil(defaultValidUntil(next));
    }
  }

  /** The saved address by id: anything in the new-address fields adds a ledger row. */
  function prefillShipping(ledgerId: number, id: number | null, label: string, address: string) {
    const usesShipping = id !== null || Boolean(address);
    if (String(ledgerId) !== useInvoiceComposerStore.getState().selectedLedgerId) {
      pendingShippingRef.current = usesShipping ? { id, label, address } : null;
    }
    setShippingSameAsBilling(!usesShipping);
    setSelectedShippingAddressId(id);
    setNewShippingLabel(label);
    setNewShippingAddress(address);
  }

  /**
   * The bill discount of a document being edited, duplicated or converted (#1154).
   * An edit keeps the document's own way; a document saved with a discount after GST
   * says so in a note. A copy is a new document, so before GST, with a note naming
   * the source's total when that took its discount after GST. A document with no
   * discount gives the same figures both ways, so it is before GST from now on.
   */
  function loadBillDiscount(
    document: { discount_type?: string | null; discount_value?: number | null; discount_mode?: DiscountMode },
    { editing, copiedFrom }: {
      editing: boolean;
      /** `discountWas`: the source's own discount, when `document` carries the copy's (lower) one. */
      copiedFrom?: { source: 'quotation' | 'invoice'; total: number; discountWas?: number | null };
    },
  ) {
    const hasDiscount = Number(document.discount_value) > 0;
    const afterGst = hasDiscount && (document.discount_mode ?? 'after_tax') === 'after_tax';
    setInvoiceDiscountType((document.discount_type as 'percentage' | 'net') || 'percentage');
    setInvoiceDiscountValue(document.discount_value != null ? String(document.discount_value) : '');
    setBillDiscountOpen(hasDiscount);
    setDiscountMode(editing && afterGst ? 'after_tax' : 'before_tax');
    setSavedAfterGst(editing && afterGst);
    if (editing || !afterGst || !copiedFrom) {
      setCopiedAfterGst(null);
      return;
    }
    const was = Number(copiedFrom.discountWas);
    const now = Number(document.discount_value);
    setCopiedAfterGst({ source: copiedFrom.source, total: copiedFrom.total, cut: was > now ? { was, now } : null });
  }

  function openBillDiscount() {
    setBillDiscountOpen(true);
    // On a phone the keyboard would jump up over the block.
    focusBillDiscountRef.current = window.matchMedia('(pointer: fine)').matches;
  }

  function startEditingQuotation(quotation: Quotation) {
    setError('');
    setSuccess('');
    setEditingInvoiceId(null);
    setConversion(null);
    setConversionOutOfDate(false);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setEditingFromChallan(null);
    setEditingQuotation(quotation);
    setVoucherType(quotation.document_type);
    setReferenceNotes(quotation.reference_notes ?? '');
    setTaxInclusive(quotation.tax_inclusive);
    setApplyRoundOff(quotation.apply_round_off);
    setTcsForm(tcsFormFromDocument(quotation));
    setTcsHadSaved(quotation.tcs_section_id != null);
    setTcsNotice('');
    loadBillDiscount(quotation, { editing: true });
    setInvoiceDate(quotation.quotation_date);
    setValidUntil(quotation.valid_until ?? '');
    validUntilEditedRef.current = true;
    const nextItems = quotationToFormItems(quotation);
    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    /* A snapshot whose saved row has since gone falls back to the new-address
       fields, so saving the edit does not quietly drop the shipping address. */
    prefillShipping(
      quotation.ledger_id,
      quotation.shipping_address_id,
      quotation.shipping_address_id === null ? (quotation.shipping_address_label ?? '') : '',
      quotation.shipping_address_id === null ? (quotation.shipping_address ?? '') : '',
    );
    setSelectedLedgerId(String(quotation.ledger_id));
  }

  function startConverting(draft: QuotationConversionDraft) {
    const invoice = draft.invoice;
    setError('');
    setSuccess('');
    setAlreadyConverted(null);
    setConversionOutOfDate(false);
    setEditingInvoiceId(null);
    setEditingQuotation(null);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setChallanAlreadyInvoiced(null);
    setEditingFromChallan(null);
    setConversion(draft);
    setVoucherType('sales');
    setSupplierInvoiceNumber('');
    setReferenceNotes(invoice.reference_notes ?? '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    // The server leaves TCS out of the draft when the company has turned it off.
    setTcsForm(tcsFormFromDocument(invoice));
    // The invoice is new: TCS shows and is sent only while the company has TCS on.
    setTcsHadSaved(false);
    setTcsNotice('');
    loadBillDiscount(
      { ...invoice, discount_mode: draft.quotation_discount_mode ?? 'after_tax' },
      {
        editing: false,
        copiedFrom: { source: 'quotation', total: draft.quotation_total_amount ?? 0, discountWas: draft.quotation_discount_value },
      },
    );
    const dates = conversionDateDefaults(readInvoiceComposerPrefs());
    setInvoiceDate(dates.invoiceDate);
    setDueDateMode(dates.dueDateMode);
    setDueDate(dates.dueDate);
    setDueDateDays(dates.dueDateDays);
    const nextItems = conversionDraftToFormItems(invoice);
    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    prefillShipping(invoice.ledger_id, invoice.shipping_address_id ?? null, '', '');
    setSelectedLedgerId(String(invoice.ledger_id));
  }

  /** Replaces the form with the quotation as it now stands. */
  async function reloadConversion(quotationId: number) {
    try {
      startConverting(await fetchConversionDraft(quotationId));
    } catch (err) {
      if (isConcurrencyConflictError(err)) {
        setError('Conflict: this invoice was modified in another tab or by another user. Reload the invoice before saving again.');
        return;
      }
      setError(getApiErrorMessage(err, 'Unable to load this document for conversion.'));
    }
  }

  function startConvertingChallan(draft: DeliveryChallanConversionDraft) {
    const invoice = draft.invoice;
    setError('');
    setSuccess('');
    setAlreadyConverted(null);
    setChallanAlreadyInvoiced(null);
    setChallanConversionOutOfDate(false);
    setConversionOutOfDate(false);
    setEditingInvoiceId(null);
    setEditingFromChallan(null);
    setEditingQuotation(null);
    setConversion(null);
    setChallanConversion(draft);
    setVoucherType('sales');
    setSupplierInvoiceNumber('');
    setReferenceNotes(invoice.reference_notes ?? '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    setTcsForm(tcsFormFromDocument(invoice));
    setTcsHadSaved(false);
    setTcsNotice('');
    loadBillDiscount({ ...invoice, discount_mode: 'before_tax' }, { editing: false });
    const dates = conversionDateDefaults(readInvoiceComposerPrefs());
    setInvoiceDate(dates.invoiceDate);
    setDueDateMode(dates.dueDateMode);
    setDueDate(dates.dueDate);
    setDueDateDays(dates.dueDateDays);
    const ledgerKey = String(invoice.ledger_id);
    const placeChoice = invoice.place_of_supply ? { ledgerId: ledgerKey, code: invoice.place_of_supply } : null;
    setPlaceOfSupplyChoice(placeChoice);
    setSavedPlaceOfSupply(null);
    const nextItems = conversionDraftToFormItems(invoice);
    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    prefillShipping(invoice.ledger_id, invoice.shipping_address_id ?? null, '', '');
    setSelectedLedgerId(ledgerKey);
  }

  /** Replaces the form with the challan as it now stands. */
  async function reloadChallanConversion(challanId: number) {
    try {
      startConvertingChallan(await fetchChallanConversionDraft(challanId));
    } catch (err) {
      if (isConcurrencyConflictError(err)) {
        setError('Conflict: this invoice was modified in another tab or by another user. Reload the invoice before saving again.');
        return;
      }
      setError(getApiErrorMessage(err, 'Unable to load this delivery challan for conversion.'));
    }
  }

  /** Leave a quotation or challan edit or a conversion: the URL is what would bring it back. */
  function clearQuotationParams() {
    if (['edit_quotation', 'from_quotation', 'from_challan'].some((key) => searchParams.has(key))) {
      setSearchParams((prev) => { prev.delete('edit_quotation'); prev.delete('from_quotation'); prev.delete('from_challan'); return prev; }, { replace: true });
    }
  }

  async function submitQuotation() {
    try {
      setSubmitting(true);
      setError('');
      setSuccess('');
      const fields: QuotationFields = {
        ledger_id: Number(selectedLedgerId),
        quotation_date: invoiceDate,
        valid_until: validUntil || null,
        reference_notes: referenceNotes.trim() || null,
        tax_inclusive: taxInclusive,
        apply_round_off: applyRoundOff,
        discount_type: invoiceDiscountType || null,
        discount_value: invoiceDiscountValue ? Number(invoiceDiscountValue) : null,
        discount_mode: discountMode,
        ...(tcsVisible ? buildTcsPayload(tcsForm, tcsSection, selectedLedger, tcsHadSaved) : {}),
        shipping_address_same_as_billing: shippingSameAsBilling,
        shipping_address_id: (!shippingSameAsBilling && selectedShippingAddressId !== null) ? selectedShippingAddressId : null,
        new_shipping_address: (!shippingSameAsBilling && selectedShippingAddressId === null && newShippingAddress.trim())
          ? { label: newShippingLabel.trim() || 'Shipping', address: newShippingAddress.trim() }
          : null,
        items: items.map(formItemToQuotationLine),
      };
      const saved = editingQuotation
        ? await updateQuotation(editingQuotation.id, fields)
        : await createQuotation({ ...fields, document_type: voucherType as Quotation['document_type'] });
      setSuccess(
        `${saved.quotation_number} ${editingQuotation ? 'updated' : 'created'}. Stock and the books are unchanged.`,
      );
      setPreviewQuotation(saved);
      resetInvoiceForm();
      clearQuotationParams();
      await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
    } catch (err) {
      if (isConcurrencyConflictError(err)) {
        setError('Conflict: this invoice was modified in another tab or by another user. Reload the invoice before saving again.');
        return;
      }
      setError(getApiErrorMessage(err, `Unable to save this ${composerDocumentName(voucherType)}`));
    } finally {
      setSubmitting(false);
    }
  }

  function startEditingInvoice(invoice: Invoice) {
    if (!invoice.ledger_id) {
      setError('This invoice is missing its ledger and cannot be edited.');
      return;
    }

    if (!invoice.items || invoice.items.length === 0) {
      setError('This invoice has no line items and cannot be edited.');
      return;
    }

    setError('');
    setSuccess('');
    setEditingInvoiceId(invoice.id);
    setEditingInvoiceStatus(invoice.status);
    setEditingInvoiceVersion((invoice as Invoice & { version?: number }).version ?? null);
    setEditingInvoiceNumber(invoice.invoice_number);
    setChallanConversion(null);
    setChallanConversionOutOfDate(false);
    setChallanAlreadyInvoiced(null);
    setEditingFromChallan(invoice.source_challan_number ?? null);
    setVoucherType(invoice.voucher_type);
    setSupplierInvoiceNumber(invoice.supplier_invoice_number ?? '');
    setReferenceNotes(invoice.voucher_type === 'sales' ? (invoice.reference_notes ?? '') : '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    setTcsForm(tcsFormFromDocument(invoice));
    setTcsHadSaved(invoice.tcs_section_id != null);
    setTcsNotice('');
    loadBillDiscount(invoice, { editing: true });
    setSelectedLedgerId(String(invoice.ledger_id));
    setPlaceOfSupplyChoice(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setSavedPlaceOfSupply(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setInvoiceDate(invoice.invoice_date ? invoice.invoice_date.slice(0, 10) : toIsoDate(new Date()));
    const dueDateState = createDueDateFormState(invoice.due_date);
    setDueDateMode(dueDateState.mode);
    setDueDate(dueDateState.exactDate);
    setDueDateDays(dueDateState.daysFromInvoice);

    setEditUnserialedProductIds(unserialedProductIds(invoice.items));
    const nextItems = invoice.items.map((line, index) => ({
      id: index + 1,
      productId: String(line.product_id),
      quantity: String(line.quantity),
      unit_price: String(line.unit_price),
      description: line.description ?? '',
      discount_type: (line.discount_type || '') as '' | 'percentage' | 'net',
      discount_value: line.discount_value != null ? String(line.discount_value) : '',
      serials: line.serial_numbers ?? [],
      autoFilled: false,
    }));

    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    // Restore shipping address state from the invoice being edited
    if (invoice.shipping_address) {
      setShippingSameAsBilling(false);
      // We only have the snapshot; pre-fill the new-address fields so the user can see what was used
      setSelectedShippingAddressId(null);
      setNewShippingLabel(invoice.shipping_address_label ?? '');
      setNewShippingAddress(invoice.shipping_address);
    } else {
      setShippingSameAsBilling(true);
      setSelectedShippingAddressId(null);
      setNewShippingLabel('');
      setNewShippingAddress('');
    }
  }

  function startDuplicatingInvoice(invoice: Invoice) {
    if (!invoice.ledger_id) {
      setError('This invoice is missing its ledger and cannot be duplicated.');
      return;
    }

    if (!invoice.items || invoice.items.length === 0) {
      setError('This invoice has no line items and cannot be duplicated.');
      return;
    }

    setError('');
    setSuccess('Invoice data loaded. Review and click Create Invoice to save.');
    setEditingInvoiceId(null);
    setVoucherType(invoice.voucher_type);
    setSupplierInvoiceNumber(invoice.supplier_invoice_number ?? '');
    setReferenceNotes(invoice.voucher_type === 'sales' ? (invoice.reference_notes ?? '') : '');
    setTaxInclusive(invoice.tax_inclusive ?? false);
    setApplyRoundOff(invoice.apply_round_off ?? false);
    setTcsForm(invoice.voucher_type === 'sales' ? tcsFormForCopy(invoice, Boolean(company?.enable_tcs)) : EMPTY_TCS_FORM);
    // A duplicate is a new invoice: it carries TCS only while the company has TCS on.
    setTcsHadSaved(false);
    setTcsNotice('');
    // Before GST an old flat discount above the subtotal comes down to it, as the server's copy does.
    loadBillDiscount(
      { ...invoice, discount_value: copiedDiscountValue(invoice) },
      { editing: false, copiedFrom: { source: 'invoice', total: Number(invoice.total_amount) || 0, discountWas: invoice.discount_value } },
    );
    setSelectedLedgerId(String(invoice.ledger_id));
    setPlaceOfSupplyChoice(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setSavedPlaceOfSupply(invoice.place_of_supply ? { ledgerId: String(invoice.ledger_id), code: invoice.place_of_supply } : null);
    setInvoiceDate(toIsoDate(new Date()));
    setDueDateMode('none');
    setDueDate('');
    setDueDateDays('');

    const nextItems = invoice.items.map((line, index) => ({
      id: index + 1,
      productId: String(line.product_id),
      quantity: String(line.quantity),
      unit_price: String(line.unit_price),
      description: line.description ?? '',
      discount_type: (line.discount_type || '') as '' | 'percentage' | 'net',
      discount_value: line.discount_value != null ? String(line.discount_value) : '',
      /* Serials are physical units, and the copy is not those units. The
         duplicate arrives with none, and cannot be saved until they are
         scanned off the handsets actually going out. */
      serials: [],
      autoFilled: false,
    }));

    itemsRef.current = nextItems;
    setItems(nextItems);
    setNextItemId(nextItems.length + 1);
    // Restore shipping address state from the invoice being duplicated
    if (invoice.shipping_address) {
      setShippingSameAsBilling(false);
      setSelectedShippingAddressId(null);
      setNewShippingLabel(invoice.shipping_address_label ?? '');
      setNewShippingAddress(invoice.shipping_address);
    } else {
      setShippingSameAsBilling(true);
      setSelectedShippingAddressId(null);
      setNewShippingLabel('');
      setNewShippingAddress('');
    }

    // Clear the duplicate query param so a refresh doesn't re-trigger
    if (searchParams.has('duplicate')) {
      setSearchParams((prev) => { prev.delete('duplicate'); return prev; }, { replace: true });
    }
  }

  async function handleSubmitInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    /* The form has noValidate, so one tap checks the fields and the serials
       together and every reason shows at once, with no browser bubble. */
    const fieldsValid = event.currentTarget.checkValidity();
    fieldErrors.flush();
    const missingSerials = voucherType === 'sales' || voucherType === 'purchase'
      ? items.filter((item) => isTrackedLine(item) && item.serials.length === 0)
      : [];
    setSerialBlockIds(missingSerials.map((item) => item.id));
    if (!fieldsValid || missingSerials.length > 0) {
      /* Once the messages, the serial notices and the strip are drawn. */
      window.setTimeout(revealFirstProblem, 0);
      return;
    }

    if (voucherType === 'receipt') {
      if (!selectedLedgerId) {
        setError('Please select a ledger to record a receipt against.');
        return;
      }
      setShowReceiptModal(true);
      return;
    }

    if (voucherType === 'payment') {
      try {
        setSubmitting(true);
        setError('');
        setSuccess('');

        const payload: PaymentCreate = {
          ledger_id: Number(selectedLedgerId),
          voucher_type: 'payment',
          amount: Number(paymentAmount),
          account_id: selectedPaymentAccountId ? Number(selectedPaymentAccountId) : null,
          date: invoiceDate ? new Date(invoiceDate).toISOString() : undefined,
          mode: paymentMode || undefined,
          reference: paymentReference.trim() || undefined,
        };

        await api.post<Payment>('/payments/', payload);
        setSuccess('Payment voucher created successfully.');
        resetInvoiceForm();
      } catch (err) {
      if (isConcurrencyConflictError(err)) {
        setError('Conflict: this invoice was modified in another tab or by another user. Reload the invoice before saving again.');
        return;
      }
        setError(getApiErrorMessage(err, 'Unable to create payment voucher'));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (isQuote) {
      await submitQuotation();
      return;
    }

    /* A line with no product, and a tracked line with no serials, were stopped
       above: the product combobox is invalid until a product is picked, and a
       tracked line with no serials is an invoice for units nobody has
       identified. Both are stated on the line and in the strip, never a toast. */

    try {
      setSubmitting(true);
      setError('');
      setSuccess('');
      setStockShortage(null);

      const isDraftSubmit = submitAsDraftRef.current;
      submitAsDraftRef.current = false;
      const payload: InvoiceCreate = {
        ledger_id: Number(selectedLedgerId),
        voucher_type: voucherType as InvoiceCreate['voucher_type'],
        invoice_date: invoiceDate,
        due_date: resolvedDueDate ?? invoiceDate,
        supplier_invoice_number: voucherType === 'purchase' ? (supplierInvoiceNumber.trim() || null) : null,
        reference_notes: isSaleLike ? (referenceNotes.trim() || null) : null,
        tax_inclusive: taxInclusive,
        apply_round_off: applyRoundOff,
        is_draft: isDraftSubmit,
        discount_type: invoiceDiscountType || null,
        discount_value: invoiceDiscountValue ? Number(invoiceDiscountValue) : null,
        discount_mode: discountMode,
        ...(tcsVisible && voucherType === 'sales' ? buildTcsPayload(tcsForm, tcsSection, selectedLedger, tcsHadSaved) : {}),
        ...(voucherType === 'sales' ? {
          place_of_supply: placeOfSupply || null,
          shipping_address_same_as_billing: shippingSameAsBilling,
          shipping_address_id: (!shippingSameAsBilling && selectedShippingAddressId !== null) ? selectedShippingAddressId : null,
          new_shipping_address: (!shippingSameAsBilling && selectedShippingAddressId === null && newShippingAddress.trim())
            ? { label: newShippingLabel.trim() || 'Shipping', address: newShippingAddress.trim() }
            : null,
        } : {}),
        items: items.map((item) => ({
          product_id: Number(item.productId),
          quantity: lineQuantity(item),
          unit_price: item.unit_price ? Number(item.unit_price) : undefined,
          description: item.description || undefined,
          discount_type: item.discount_type || null,
          discount_value: item.discount_value ? Number(item.discount_value) : null,
          serial_numbers: item.serials.length > 0 ? item.serials : undefined,
        })),
      };

      if (editingInvoiceId) {
        const res = await api.put<Invoice>(`/invoices/${editingInvoiceId}`, {
          ...payload,
          ...(editingInvoiceVersion !== null ? { expected_version: editingInvoiceVersion } : {}),
        });
        setSuccess(invoiceToastMessage({
          action: 'edit',
          voucherType: voucherType === 'purchase' ? 'purchase' : 'sales',
          number: res.data.invoice_number,
          lines: payload.items,
          products,
        }));
        setPreviewInvoice(res.data);
        if (searchParams.has('edit')) {
          setSearchParams((prev) => { prev.delete('edit'); return prev; }, { replace: true });
        }
      } else if (challanConversion) {
        const res = await convertDeliveryChallan(challanConversion.challan_id, { ...payload, challan_updated_at: challanConversion.invoice.challan_updated_at });
        setSuccess(`Invoice ${res.invoice_number} created from delivery challan ${challanConversion.challan_number}.`);
        setPreviewInvoice(res);
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: deliveryChallanQueryKeys.all });
      } else if (conversion) {
        const res = await api.post<Invoice>(`/quotations/${conversion.quotation_id}/convert`, conversionPayload(payload, conversion));
        setSuccess(invoiceToastMessage({
          action: 'fromQuotation',
          voucherType: 'sales',
          number: res.data.invoice_number,
          sourceNumber: conversion.quotation_number,
          lines: payload.items,
          products,
        }));
        setPreviewInvoice(res.data);
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
      } else {
        const res = await api.post<Invoice>('/invoices/', payload);
        const baseMsg = invoiceToastMessage({
          action: 'create',
          voucherType: voucherType === 'purchase' ? 'purchase' : 'sales',
          number: res.data.invoice_number,
          lines: payload.items,
          products,
        });
        const warningNote =
          res.data.warnings?.includes('invoice_date_outside_fy') && activeFY
            ? ` ⚠️ Date is outside the active financial year (${activeFY.label}).`
            : '';
        setSuccess(baseMsg + warningNote);
        setPreviewInvoice(res.data);
        if (voucherType === 'sales') useFirstInvoiceTourStore.getState().invoiceCreated();
      }

      // The company has an invoice now: the composer stops offering the first-invoice next step.
      queryClient.setQueriesData({ queryKey: FIRST_INVOICE_QUERY_KEY }, true);
      resetInvoiceForm();
      await refreshInvoicesAfterMutation();
    } catch (err) {
      if (isConcurrencyConflictError(err)) {
        setError('Conflict: this invoice was modified in another tab or by another user. Reload the invoice before saving again.');
        return;
      }
      const challanAlreadyInvoicedError = challanConversion ? readChallanAlreadyInvoiced(err) : null;
      if (challanAlreadyInvoicedError) {
        /* In this order: resetting the form clears the banner. */
        resetInvoiceForm();
        setChallanAlreadyInvoiced(challanAlreadyInvoicedError);
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: deliveryChallanQueryKeys.all });
        return;
      }
      if (challanConversion && getApiErrorCode(err) === 'challan_changed') {
        setChallanConversionOutOfDate(true);
      }
      if (conversion && getApiErrorCode(err) === 'quotation_already_converted') {
        /* Someone got there first, or this is a stale tab. Nothing went wrong and
           there is nothing to fix on this form: say where the invoice is. */
        const detail = (err as { response?: { data?: { detail?: { invoice_number?: string | null } } } }).response?.data?.detail;
        /* In this order: resetting the form clears the banner. */
        resetInvoiceForm();
        setAlreadyConverted({
          message: getApiErrorMessage(err, 'This was already converted to an invoice.'),
          invoiceNumber: detail?.invoice_number ?? null,
        });
        clearQuotationParams();
        await queryClient.invalidateQueries({ queryKey: quotationQueryKeys.all });
        return;
      }
      if (conversion && getApiErrorCode(err) === 'quotation_changed') {
        /* Keep the form: what is on it may be worth comparing before it is replaced. */
        setConversionOutOfDate(true);
      }
      /* Keep the form as it is; the notice beside the button offers the fix. */
      setStockShortage(readStockShortage(err));
      setError(getApiErrorMessage(err, editingInvoiceId ? 'Unable to update invoice' : 'Unable to create invoice'));
    } finally {
      setSubmitting(false);
    }
  }

  const trackedEntries = items
    .map((item, index) => ({ item, index }))
    .filter((entry) => isTrackedLine(entry.item));
  const scanTargetEntry =
    trackedEntries.find((entry) => entry.item.id === scanTargetItemId) ?? trackedEntries[trackedEntries.length - 1] ?? null;
  const hasTrackedProducts = !isQuote && products.some((product) => product.track_serials);
  /* Tells the first-invoice walkthrough what is on the page. It only ever reads this. */
  const reportToTour = useFirstInvoiceTourStore((state) => state.report);
  const ledgerFormOpen = useInvoiceComposerStore((state) => state.showLedgerCreateModal);
  const productFormOpen = useInvoiceComposerStore((state) => state.showProductCreateModal);
  const stockFormOpen = useInvoiceComposerStore((state) => state.showStockUpdateModal);
  const composerLoaded = Boolean(composerQuery.data);
  const productChosen = items.some((item) => Boolean(item.productId));
  useEffect(() => {
    if (!composerLoaded) return;
    reportToTour({
      ledgerCount: ledgers.length,
      productCount: products.length,
      ledgerChosen: Boolean(selectedLedgerId),
      productChosen,
      isSales: voucherType === 'sales',
      stockShortage: Boolean(stockShortage),
      ledgerFormOpen,
      productFormOpen,
      stockFormOpen,
    });
  }, [composerLoaded, ledgers.length, products.length, selectedLedgerId, productChosen, voucherType, stockShortage, ledgerFormOpen, productFormOpen, stockFormOpen, reportToTour]);
  useEffect(() => () => reportToTour(null), [reportToTour]);

  const composerLocked = conversion !== null || challanConversion !== null || editingQuotation !== null || editingInvoiceId !== null;
  const billTypeRow = showBillTypeRow({
    hasInvoice: companyHasInvoice,
    urlPicksDocument,
    voucherType,
    locked: composerLocked,
    changeChosen: billTypeChanged,
  });
  const documentName = composerDocumentName(voucherType);
  const conversionLedgerChanged = conversion !== null && Number(selectedLedgerId) !== conversion.invoice.ledger_id;
  const conversionShortfalls = conversion
    ? conversionLineShortfalls(conversion.invoice.items, items.map((item) => ({ productId: Number(item.productId), quantity: lineQuantity(item) })))
    : [];
  const challanNotes = challanConversion
    ? challanQuantityNotes(
      challanConversion.challan_items,
      items.map((item) => ({ productId: Number(item.productId), quantity: lineQuantity(item) })),
      products,
    )
    : [];
  const isDefaultEntryTitle = !editingInvoiceId && !editingQuotation && !conversion && !challanConversion;
  const pickerItem = pickerItemId !== null ? items.find((item) => item.id === pickerItemId) ?? null : null;
  const pickerProduct = pickerItem ? findProduct(Number(pickerItem.productId)) : undefined;

  return (
    <div className="page-grid invoice-composer-page">
      <section className="page-hero">
        <div>
          <p className="eyebrow composer-hide-phone">{isQuote ? 'Quotations' : 'Invoices'}</p>
          <h1 className="page-title">{isQuote ? (voucherType === 'proforma' ? 'Proforma composer' : 'Quotation composer') : 'Invoice composer'}</h1>
          <p className="section-copy composer-hide-phone">
            {isQuote
              ? 'An offer, not a tax invoice. Saving this moves no stock and reaches no report.'
              : 'Pick who you are billing, add the items they bought, and save. Prices and tax come from your product list.'}
          </p>
          <p className="section-copy composer-show-phone">{COMPOSER_PHONE_DESCRIPTION}</p>
          <Link className="button button--ghost composer-saved-link" to={savedDocumentsRoute(isQuote, voucherType)}>
            {savedDocumentsLabel(isQuote, voucherType)}
          </Link>
        </div>
        <div className="status-chip composer-hide-phone">{plural(invoiceTotal, 'invoice')} listed</div>
      </section>

      <StatusToasts
        error={feedbackError || error}
        success={success || feedbackSuccess}
        onClearError={() => {
          setError('');
          clearFeedbackError();
        }}
        onClearSuccess={() => {
          setSuccess('');
          clearFeedbackSuccess();
        }}
      />

      <section className="content-grid content-grid--single">
        <article className="panel stack">
          <div className={`panel__header${isDefaultEntryTitle ? ' composer-hide-phone' : ''}`}>
            <div>
              <p className="eyebrow">Create {documentName}</p>
              <h2 className="nav-panel__title">
                {editingInvoiceId ? editingInvoiceTitle(editingInvoiceId, editingInvoiceNumber)
                  : editingQuotation ? `Editing ${editingQuotation.quotation_number}`
                    : conversion ? `Converting ${conversion.quotation_number}`
                      : challanConversion ? `Converting ${challanConversion.challan_number}` : 'Order entry'}
              </h2>
            </div>
            <div className="button-row composer-hide-phone" style={{ justifyContent: 'flex-end' }}>
              <div className="status-chip">Projected total {formatCurrency(projectedTotalAmount, activeCurrencyCode)}</div>
            </div>
          </div>

          <p className="muted-text composer-show-phone composer-billing-line">{billingAsLine(company?.name)}</p>

          <ComposerNextStep
            isNewSalesInvoice={!isQuote && voucherType === 'sales' && isDefaultEntryTitle}
            ledgerChosen={Boolean(selectedLedgerId)}
            productChosen={Boolean(items[0]?.productId)}
          />

          <div className="summary-box composer-hide-phone">
            <p className="eyebrow">Billing company</p>
            <p className="summary-box__value" style={{ fontSize: '1.25rem' }}>
              {company?.name?.trim() ? company.name : 'Company not configured'}
            </p>
            <p className="muted-text">
              {company?.gst ? `GSTIN: ${company.gst} · ` : ''}
              {company?.phone_number ? `Phone: ${company.phone_number}` : 'Set details in Company page'}
            </p>
            <p className="muted-text">Currency: {activeCurrencyCode}</p>
            {(company?.email || company?.website) ? (
              <p className="muted-text">
                {company?.email ? `Email: ${company.email}` : ''}
                {company?.email && company?.website ? ' · ' : ''}
                {company?.website ? `Web: ${company.website}` : ''}
              </p>
            ) : null}
            <p className="muted-text">{company?.address || ''}</p>
            {company?.bank_name || company?.account_number ? (
              <p className="muted-text">
                Bank: {company?.bank_name || 'N/A'}
                {company?.branch_name ? ` (${company.branch_name})` : ''} · A/C: {company?.account_number || 'N/A'}
                {company?.ifsc_code ? ` · IFSC: ${company.ifsc_code}` : ''}
              </p>
            ) : null}
          </div>

          {alreadyConverted ? (
            <div className="summary-box" data-testid="quotation-already-converted">
              <p className="eyebrow">Already invoiced</p>
              <p>{alreadyConverted.message}</p>
              {alreadyConverted.invoiceNumber ? (
                <Link to={`/invoices-view?search=${encodeURIComponent(alreadyConverted.invoiceNumber)}`}>Open invoice</Link>
              ) : null}
            </div>
          ) : null}

          {conversion ? (
            <div className="summary-box" data-testid="quotation-conversion-banner">
              <p className="eyebrow">Creating a tax invoice from {conversion.quotation_number}</p>
              <p className="muted-text">
                Review it, scan any serials and save. This takes stock out, uses the next invoice number and closes the {conversion.document_type === 'proforma' ? 'proforma' : 'quotation'}.
              </p>
              {conversionOutOfDate ? (
                <div data-testid="quotation-conversion-out-of-date">
                  <p className="field-warning" data-warning="quotation_changed">
                    ⚠️ {conversion.quotation_number} was changed after this was opened, so it cannot be saved from here. Loading the latest version replaces what is on this form.
                  </p>
                  <button type="button" className="button button--secondary" onClick={() => void reloadConversion(conversion.quotation_id)}>
                    Load the latest version
                  </button>
                </div>
              ) : null}
              {/* A discount lowered to the subtotal is said in the copy note under the totals (#1154). */}
              {conversion.warnings.filter((warning) => warning.code !== 'discount_capped').map((warning) => (
                <p key={`${warning.code}-${warning.message}`} className="field-warning" data-warning={warning.code}>
                  ⚠️ {warning.message}
                </p>
              ))}
              {conversionShortfalls.map((line) => (
                <p key={line.productId} className="field-warning" data-warning="quantity_reduced">
                  ⚠️ {findProduct(line.productId)?.name ?? `Product ${line.productId}`}: {line.onInvoice} of {line.quoted} on this invoice. The rest will not stay open on the {conversion.document_type === 'proforma' ? 'proforma' : 'quotation'}.
                </p>
              ))}
              {conversionLedgerChanged ? (
                <p className="field-warning" data-warning="ledger_changed">
                  ⚠️ This invoice is going to a different ledger than the one it was quoted to.
                </p>
              ) : null}
            </div>
          ) : null}

          {challanAlreadyInvoiced ? (
            <div className="summary-box" data-testid="challan-already-invoiced">
              <p className="eyebrow">Already invoiced</p>
              <p>{challanAlreadyInvoiced.message}</p>
              {challanAlreadyInvoiced.invoiceNumber ? (
                <Link to={`/invoices-view?search=${encodeURIComponent(challanAlreadyInvoiced.invoiceNumber)}`}>Open invoice</Link>
              ) : null}
            </div>
          ) : null}

          {challanConversion ? (
            <div className="summary-box" data-testid="challan-conversion-banner">
              <p className="eyebrow">Creating a tax invoice from delivery challan {challanReferenceText(challanConversion.challan_number, challanConversion.challan_date)}</p>
              <p className="muted-text">
                Review it and save. The challan&apos;s goods are already out of stock, so only quantity changes move stock now. Saving marks the challan as invoiced.
              </p>
              {challanConversionOutOfDate ? (
                <div data-testid="challan-conversion-out-of-date">
                  <p className="field-warning" data-warning="challan_changed">
                    ⚠️ {challanConversion.challan_number} was changed after this was opened, so it cannot be saved from here. Loading the latest version replaces what is on this form.
                  </p>
                  <button type="button" className="button button--secondary" onClick={() => void reloadChallanConversion(challanConversion.challan_id)}>
                    Load latest version
                  </button>
                </div>
              ) : null}
              {challanConversion.warnings.map((warning) => (
                <p key={`${warning.code}-${warning.message}`} className="field-warning" data-warning={warning.code}>
                  ⚠️ {warning.message}
                </p>
              ))}
              {challanNotes.map((note) => (
                <p key={note.productId} className="field-warning" data-testid="challan-quantity-note">⚠️ {note.message}</p>
              ))}
            </div>
          ) : null}

          {editingInvoiceId && editingFromChallan ? (
            <p className="muted-text" data-testid="invoice-from-challan-note">
              Made from delivery challan {editingFromChallan}. Saving moves stock only by what you change here.
            </p>
          ) : null}

          {editingQuotation?.status === 'accepted' ? (
            <p className="field-warning" data-testid="quotation-accepted-edit-warning">
              ⚠️ The customer accepted this version. Editing keeps it marked accepted, so reopen it first if they need to agree to the changes.
            </p>
          ) : null}

          <form ref={composerFormRef} className="stack" noValidate onSubmit={handleSubmitInvoice} onInvalidCapture={fieldErrors.onInvalidCapture}>
            <div className="field-grid">
              {billTypeRow ? (
                <BillTypeRow onChange={() => setBillTypeChanged(true)} />
              ) : (
                <VoucherTypeSelect
                  afterChange={billTypeChanged}
                  value={voucherType}
                  disabled={composerLocked}
                  onChange={(value) => changeVoucherType(value as ComposerVoucherType)}
                >
                  {voucherTypeOptions({
                    firstRunChange: billTypeChanged && isFirstRun(companyHasInvoice) && !urlPicksDocument && !composerLocked,
                    allowOffers: !editingInvoiceId && !conversion && !challanConversion,
                  }).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </VoucherTypeSelect>
              )}

              <div className="field">
                <div className="field__label-row">
                  <label htmlFor="invoice-ledger">{counterparty.label}</label>
                  <button type="button" className="link-button" onClick={openLedgerCreateModal}>
                    <Plus size={13} />
                    {counterparty.newLabel}
                  </button>
                </div>
                <LedgerCombobox
                  id="invoice-ledger"
                  ledgers={ledgers}
                  value={selectedLedgerId}
                  onChange={setSelectedLedgerId}
                  required
                  requiredMessage={counterparty.missingMessage}
                  emptyPlaceholder={counterparty.emptyPlaceholder}
                  keepEnabledWhenEmpty
                />
                {selectedLedger?.gst ? <p className="field-hint composer-show-phone composer-ledger-gstin">GSTIN {selectedLedger.gst}</p> : null}
                <FieldError id="invoice-ledger" errors={fieldErrors.errors} />
                {fieldErrors.errors['invoice-ledger'] ? (
                  <button type="button" className="button button--secondary" style={{ width: '100%', minHeight: 44 }} onClick={openLedgerCreateModal}>
                    {counterparty.addLabel}
                  </button>
                ) : null}
                {composerQuery.data && ledgers.length === 0 ? <FirstCustomerBox onAdd={openLedgerCreateModal} /> : null}
              </div>

              {voucherType === 'sales' && company?.gst?.trim() ? (
                <PlaceOfSupplyField
                  id="invoice-place-of-supply"
                  value={placeOfSupply}
                  onChange={(code) => setPlaceOfSupplyChoice({ ledgerId: selectedLedgerId, code })}
                  warning={placeOfSupplyWarning}
                />
              ) : null}

              {gstPreflight.length > 0 ? (
                <details className="gst-preflight" open={gstPreflightNeedsAttention > 0}>
                  <summary>
                    GST preflight
                    <span className={gstPreflightNeedsAttention > 0 ? 'status-chip status-chip--warning' : 'status-chip status-chip--success'}>
                      {gstPreflightNeedsAttention > 0 ? `${gstPreflightNeedsAttention} to review` : 'Checks passed'}
                    </span>
                  </summary>
                  <ul className="gst-preflight__list">
                    {gstPreflight.map((check) => (
                      <li key={check.key}>
                        <span className={`status-chip status-chip--${check.status === 'ready' ? 'success' : check.status === 'error' ? 'error' : 'warning'}`}>
                          {check.status === 'ready' ? 'Ready' : check.status === 'error' ? 'Fix' : 'Review'}
                        </span>
                        <span><strong>{check.label}.</strong> {check.detail}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="gst-preflight__note">For period-wide checks, run <Link to="/gstr1">GSTR-1 validation</Link> before exporting the return.</p>
                </details>
              ) : null}

              <div className="field">
                <label htmlFor="invoice-date">{isQuote ? (voucherType === 'proforma' ? 'Proforma date' : 'Quotation date') : 'Invoice date'}</label>
                <input
                  id="invoice-date"
                  className="input"
                  type="date"
                  value={invoiceDate}
                  onChange={(event) => changeDocumentDate(event.target.value)}
                  required
                />
                <FieldError id="invoice-date" errors={fieldErrors.errors} />
                <FYDateWarning date={invoiceDate} outcome={`The ${documentName} will still be created.`} />
              </div>

              {voucherType === 'purchase' ? (
                <div className="field">
                  <label htmlFor="invoice-supplier-ref">Supplier Invoice / Serial No.</label>
                  <input
                    id="invoice-supplier-ref"
                    className="input"
                    type="text"
                    value={supplierInvoiceNumber}
                    onChange={(event) => setSupplierInvoiceNumber(event.target.value)}
                    placeholder="e.g. SUP/2026-27/0142"
                  />
                  <small className="field-hint">Shown on Purchase Feed, Payables, GSTR-2B &amp; printed bill for easy identification.</small>
                </div>
              ) : null}

              {isQuote ? (
                <div className="field">
                  <label htmlFor="quotation-valid-until">Valid until</label>
                  <input
                    id="quotation-valid-until"
                    className="input"
                    type="date"
                    value={validUntil}
                    min={invoiceDate || undefined}
                    onChange={(event) => {
                      validUntilEditedRef.current = true;
                      setValidUntil(event.target.value);
                    }}
                  />
                  <p className="muted-text" style={{ marginBottom: 0 }}>Leave blank if it does not expire.</p>
                </div>
              ) : null}
            </div>

            <label className="form-advanced-toggle">
              <input
                type="checkbox"
                checked={showAdvanced}
                onChange={(event) => {
                  setShowAdvanced(event.target.checked);
                  updateInvoiceComposerPrefs({ showAdvanced: event.target.checked });
                }}
              />
              <span className="form-advanced-toggle__label">Advanced options</span>
              <span className="form-advanced-toggle__hint">{advancedSummary}</span>
            </label>

            {showAdvanced ? (
              <div className="field-grid">
              {voucherType !== 'payment' && voucherType !== 'receipt' && !isQuote ? (
                <>
                  <div className="field">
                    <label htmlFor="invoice-due-mode">Due date</label>
                    <select
                      id="invoice-due-mode"
                      className="select"
                      value={dueDateMode}
                      onChange={(event) => {
                        const mode = event.target.value as DueDateMode;
                        setDueDateMode(mode);
                        updateInvoiceComposerPrefs({ dueDateMode: mode });
                      }}
                    >
                      <option value="none">No due date</option>
                      <option value="exact">Choose exact date</option>
                      <option value="days">Set days from invoice date</option>
                    </select>
                  </div>

                  {dueDateMode === 'exact' ? (
                    <div className="field">
                      <label htmlFor="invoice-due-date">Exact due date</label>
                      <input
                        id="invoice-due-date"
                        className="input"
                        type="date"
                        value={dueDate}
                        min={invoiceDate || undefined}
                        onChange={(event) => setDueDate(event.target.value)}
                      />
                    </div>
                  ) : null}

                  {dueDateMode === 'days' ? (
                    <div className="field">
                      <label htmlFor="invoice-due-days">Days from invoice date</label>
                      <input
                        id="invoice-due-days"
                        className="input"
                        type="number"
                        min="0"
                        max="9999"
                        step="1"
                        value={dueDateDays}
                        onChange={(event) => {
                          setDueDateDays(event.target.value);
                          updateInvoiceComposerPrefs({ dueDateDays: event.target.value });
                        }}
                        placeholder="0"
                      />
                    </div>
                  ) : null}

                  {dueDateMode !== 'none' ? (
                    <div className="field" style={{ gridColumn: '1 / -1' }}>
                      <p className="muted-text" style={{ margin: 0 }}>
                        {resolvedDueDate
                          ? `Resolved due date: ${formatInvoiceDateLabel(resolvedDueDate)}`
                          : 'Select a valid due date or enter the number of days from the invoice date.'}
                      </p>
                    </div>
                  ) : null}
                </>
              ) : null}

              {isSaleLike ? (
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <label htmlFor="invoice-reference-notes">Customer Note / Reference Notes</label>
                  <RichTextEditor
                    id="invoice-reference-notes"
                    label="Customer Note"
                    value={referenceNotes}
                    onChange={setReferenceNotes}
                    placeholder="Add a customer note, PO number, or delivery instructions…"
                  />
                  <p className="muted-text" style={{ marginBottom: 0 }}>
                    Optional: formatted customer note or PO reference printed on the invoice, proforma, or quotation PDF.
                  </p>
                </div>
              ) : null}

              {isSaleLike ? (
                <div className="field" style={{ gridColumn: '1 / -1' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                    <input
                      id="invoice-shipping-same"
                      type="checkbox"
                      checked={shippingSameAsBilling}
                      onChange={(e) => {
                        setShippingSameAsBilling(e.target.checked);
                        if (e.target.checked) {
                          setSelectedShippingAddressId(null);
                          setNewShippingLabel('');
                          setNewShippingAddress('');
                        }
                      }}
                    />
                    <label htmlFor="invoice-shipping-same" style={{ marginBottom: 0, cursor: 'pointer' }}>
                      Shipping address same as billing address
                    </label>
                  </div>

                  {!shippingSameAsBilling ? (
                    <div className="stack" style={{ gap: '8px', paddingLeft: '0' }}>
                      {ledgerAddresses.length > 0 ? (
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label htmlFor="invoice-shipping-select">Saved addresses</label>
                          <select
                            id="invoice-shipping-select"
                            className="select"
                            value={selectedShippingAddressId ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '') {
                                setSelectedShippingAddressId(null);
                              } else if (val === '__new__') {
                                setSelectedShippingAddressId(null);
                                setNewShippingLabel('');
                                setNewShippingAddress('');
                              } else {
                                const id = Number(val);
                                setSelectedShippingAddressId(id);
                                const found = ledgerAddresses.find((a) => a.id === id);
                                if (found) {
                                  setNewShippingLabel(found.label);
                                  setNewShippingAddress(found.address);
                                }
                              }
                            }}
                          >
                            <option value="">-- Select saved address --</option>
                            {ledgerAddresses.map((addr) => (
                              <option key={addr.id} value={addr.id}>
                                {addr.label} — {addr.address.slice(0, 50)}{addr.address.length > 50 ? '…' : ''}
                              </option>
                            ))}
                            <option value="__new__">+ Enter new address</option>
                          </select>
                        </div>
                      ) : null}

                      {(selectedShippingAddressId === null) ? (
                        <>
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor="invoice-shipping-label">Address label</label>
                            <input
                              id="invoice-shipping-label"
                              className="input"
                              type="text"
                              value={newShippingLabel}
                              onChange={(e) => setNewShippingLabel(e.target.value)}
                              placeholder="e.g. Warehouse, Site A"
                            />
                          </div>
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor="invoice-shipping-address">Shipping address</label>
                            <textarea
                              id="invoice-shipping-address"
                              className="input"
                              rows={3}
                              value={newShippingAddress}
                              onChange={(e) => setNewShippingAddress(e.target.value)}
                              placeholder="Full shipping / delivery address"
                            />
                            <p className="muted-text" style={{ marginBottom: 0 }}>
                              This address will be saved to the ledger for future use.
                            </p>
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              </div>
            ) : null}

            {showAdvanced && voucherType !== 'payment' && voucherType !== 'receipt' ? (
              <div className="stack" style={{ gap: '8px' }}>
                <div className="field" style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: 0 }}>
                  <input
                    id="invoice-apply-round-off"
                    type="checkbox"
                    checked={applyRoundOff}
                    onChange={(event) => {
                      setApplyRoundOff(event.target.checked);
                      updateInvoiceComposerPrefs({ applyRoundOff: event.target.checked });
                    }}
                  />
                  <label htmlFor="invoice-apply-round-off" style={{ marginBottom: 0, cursor: 'pointer' }}>Apply round off</label>
                </div>
                {applyRoundOff ? (
                  <p className="muted-text" style={{ marginTop: 0 }}>
                    Round off: {formatCurrency(roundOffPreviewAmount, activeCurrencyCode)} · Adjusted total: {formatCurrency(projectedTotalAmount, activeCurrencyCode)}
                  </p>
                ) : null}

              </div>
            ) : null}

            {voucherType === 'payment' ? (
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="payment-account">Account</label>
                  <select
                    id="payment-account"
                    className="select"
                    value={selectedPaymentAccountId}
                    onChange={(event) => setSelectedPaymentAccountId(event.target.value)}
                  >
                    <option value="">Unallocated</option>
                    {companyAccounts.map((account) => (
                      <option key={account.id} value={account.id}>
                        {account.display_name} ({account.account_type})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="payment-mode">Payment mode</label>
                  <select
                    id="payment-mode"
                    className="select"
                    value={paymentMode}
                    onChange={(event) => setPaymentMode(event.target.value)}
                  >
                    <option value="cash">Cash</option>
                    <option value="cheque">Cheque</option>
                    <option value="upi">UPI</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="payment-reference">Reference #</label>
                  <input
                    id="payment-reference"
                    className="input"
                    type="text"
                    value={paymentReference}
                    onChange={(event) => setPaymentReference(event.target.value)}
                    placeholder="Cheque no. or UPI transaction ID"
                  />
                </div>
                <div className="field">
                  <label htmlFor="payment-amount">Amount</label>
                  <input
                    id="payment-amount"
                    className="input"
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={paymentAmount}
                    onChange={(event) => setPaymentAmount(event.target.value)}
                    placeholder="0.00"
                    required
                  />
                  <FieldError id="payment-amount" errors={fieldErrors.errors} />
                </div>
              </div>
            ) : null}

            {voucherType !== 'payment' && voucherType !== 'receipt' ? (
              <div className="stack">
                <div className="line-items__header">
                  <p className="eyebrow" style={{ margin: 0 }}>Line items</p>
                  <div className="line-items__tools">
                    <TaxInclusiveToggle
                      id="invoice-tax-inclusive"
                      checked={taxInclusive}
                      onChange={(checked) => {
                        setTaxInclusive(checked);
                        updateInvoiceComposerPrefs({ taxInclusive: checked });
                      }}
                      example={firstLineGstExample}
                    />
                    <button type="button" className="link-button" onClick={addItem} disabled={products.length === 0}>
                      <Plus size={13} />
                      Add line
                    </button>
                    <button type="button" className="button button--secondary button--small" onClick={openProductCreateModal}>
                      <Plus size={13} />
                      New product
                    </button>
                    <button type="button" className="link-button" onClick={() => openStockUpdateModal()}>
                      <Boxes size={13} />
                      Update stock
                    </button>
                  </div>
                </div>
                {hasTrackedProducts ? (
                  <ScanBar
                    mode={voucherType === 'purchase' ? 'purchase' : 'sales'}
                    onResolve={handleScanResolution}
                    target={
                      scanTargetEntry
                        ? {
                            lineNumber: scanTargetEntry.index + 1,
                            productName: findProduct(Number(scanTargetEntry.item.productId))?.name ?? 'this line',
                          }
                        : null
                    }
                    inputRef={scanInputRef}
                  />
                ) : null}
                {items.map((item, index) => {
                  const selectedProduct = products.find((product) => product.id === Number(item.productId));
                  const selectedUnit = selectedProduct?.unit || 'Pieces';
                  const allowDecimalQuantity = Boolean(selectedProduct?.allow_decimal);
                  const tracked = lineNeedsSerials(item, selectedProduct, { isQuote, unserialed: unserialedOnEdit });
                  const quantityValue = tracked ? String(item.serials.length) : item.quantity;
                  const unitPrice = item.unit_price ? Number(item.unit_price) : (selectedProduct?.price || 0);
                  const gstRate = selectedProduct?.gst_rate || 0;
                  const { lineTotal, taxAmount } = computeLineTotal({
                    unitPrice,
                    quantity: Number(quantityValue || 0),
                    gstRate,
                    taxInclusive,
                    discountType: item.discount_type,
                    discountValue: Number(item.discount_value),
                    interstateSupply: composerInterstateSupply,
                  });
                  /* Each message follows its own field: right under it on a phone, and
                     in one row under the line's fields, column by column, on wider
                     screens (styles.css, .line-item__error). */
                  const lineError = (field: LineField) => {
                    const kind = shownLineProblem(item, field);
                    return (
                      <FieldError
                        id={lineFieldId(field, item.id)}
                        errors={fieldErrors.errors}
                        text={kind ? fieldProblemMessage(kind) : null}
                        className={`line-item__error line-item__error--${field}`}
                      />
                    );
                  };
                  const serialBlocked = serialBlockIds.includes(item.id);

                  return (
                    <div
                      key={item.id}
                      id={`invoice-line-${item.id}`}
                      className={`line-item line-item--discount${draggedIndex === index ? ' is-dragging' : ''}${dragOverIndex === index && draggedIndex !== index ? ' is-drag-over' : ''}`}
                      data-flash={flashItemId === item.id ? 'on' : undefined}
                      draggable={items.length > 1 && dragHandleItemId === item.id}
                      onDragStart={(e) => {
                        setDraggedIndex(index);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(index));
                      }}
                      onDragOver={(e) => {
                        if (draggedIndex === null) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverIndex !== index) setDragOverIndex(index);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedIndex !== null && draggedIndex !== index) {
                          reorderItem(draggedIndex, index);
                        }
                        setDraggedIndex(null);
                        setDragOverIndex(null);
                        setDragHandleItemId(null);
                      }}
                      onDragEnd={() => {
                        setDraggedIndex(null);
                        setDragOverIndex(null);
                        setDragHandleItemId(null);
                      }}
                    >
                      <div className="field">
                        <label htmlFor={`invoice-product-${item.id}`} className="line-item__label-with-drag">
                          {items.length > 1 ? (
                            <span
                              className="line-item__drag-handle"
                              title="Drag to reorder line item"
                              onMouseDown={() => setDragHandleItemId(item.id)}
                              onMouseUp={() => setDragHandleItemId(null)}
                            >
                              <GripVertical size={14} aria-hidden="true" />
                            </span>
                          ) : null}
                          <span>Line {index + 1}</span>
                        </label>
                        {index === 0 && composerQuery.data && products.length === 0 ? (
                          <FirstItemButton id={`invoice-product-${item.id}`} onClick={() => openProductCreateFromLine('', item.id)} />
                        ) : (
                        <ProductCombobox
                          id={`invoice-product-${item.id}`}
                          products={products}
                          value={item.productId}
                          onChange={(productId, newProduct) => {
                            updateItem(item.id, 'productId', productId);
                            updateItem(item.id, 'unit_price', String(newProduct.price));
                          }}
                          onCreateNew={(name) => openProductCreateFromLine(name, item.id)}
                          required
                        />
                        )}
                      </div>
                      {lineError('product')}

                      <div className="field">
                        <label htmlFor={`invoice-quantity-${item.id}`}>
                          Qty ({selectedUnit})
                          {tracked ? <Lock size={11} className="field__lock" aria-hidden="true" /> : null}
                        </label>
                        <input
                          id={`invoice-quantity-${item.id}`}
                          className="input"
                          type="number"
                          min={allowDecimalQuantity ? '0.001' : '1'}
                          step={allowDecimalQuantity ? '0.001' : '1'}
                          max={allowDecimalQuantity ? '999999999.999' : '999999999'}
                          value={quantityValue}
                          disabled={tracked}
                          title={tracked ? 'Quantity follows the serial numbers' : undefined}
                          onChange={(event) => updateItem(item.id, 'quantity', event.target.value)}
                          required
                        />
                      </div>
                      {lineError('quantity')}

                      <div className="field">
                        <label htmlFor={`invoice-price-${item.id}`}>{priceColumnLabel(taxInclusive)}</label>
                        <input
                          id={`invoice-price-${item.id}`}
                          className="input"
                          type="number"
                          step="0.01"
                          min="0"
                          value={item.unit_price}
                          onChange={(event) => updateItem(item.id, 'unit_price', event.target.value)}
                          placeholder={selectedProduct ? String(selectedProduct.price) : '0.00'}
                          /* A blank price saves at the catalogue price, and at ₹0 when that is 0. */
                          ref={(input) => input?.setCustomValidity(lineFieldProblem(item, 'price') === 'price-missing' ? 'Enter a price' : '')}
                        />
                      </div>
                      {lineError('price')}

                      <div className="field line-item__discount">
                        <label htmlFor={`item-disc-value-${item.id}`}>Discount</label>
                        <div className="line-item__discount-modes">
                          <input
                            id={`item-disc-pct-${item.id}`}
                            type="radio"
                            name={`item-disc-type-${item.id}`}
                            value="percentage"
                            checked={item.discount_type === 'percentage'}
                            onChange={() => updateItem(item.id, 'discount_type', 'percentage')}
                          />
                          <label htmlFor={`item-disc-pct-${item.id}`}>%</label>
                          <input
                            id={`item-disc-net-${item.id}`}
                            type="radio"
                            name={`item-disc-type-${item.id}`}
                            value="net"
                            checked={item.discount_type === 'net'}
                            onChange={() => updateItem(item.id, 'discount_type', 'net')}
                          />
                          <label htmlFor={`item-disc-net-${item.id}`}>Flat</label>
                        </div>
                        <input
                          id={`item-disc-value-${item.id}`}
                          className="input"
                          type="number"
                          step="0.01"
                          min="0"
                          max={item.discount_type === 'percentage' ? '100' : undefined}
                          value={item.discount_value}
                          onChange={(event) => updateItem(item.id, 'discount_value', event.target.value)}
                          placeholder="0"
                        />
                      </div>
                      {lineError('discount')}

                      <div className="line-item__price">
                        <span className="line-item__label">Line total</span>
                        <div className="line-item__price-value">
                          <span>{formatCurrency(lineTotal, activeCurrencyCode)}</span>
                          <span className="table-subtext">
                            {formatInvoiceTaxBreakdown({
                              gstRate,
                              taxAmount,
                              currencyCode: activeCurrencyCode,
                              interstateSupply: composerInterstateSupply,
                            })}
                          </span>
                        </div>
                      </div>

                      <div className="line-item__actions">
                        <button
                          type="button"
                          className="button button--ghost button--icon"
                          onClick={() => moveItem(index, -1)}
                          disabled={index === 0}
                          title={`Move line item ${index + 1} up`}
                          aria-label={`Move line item ${index + 1} up`}
                        >
                          <ChevronUp size={15} />
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--icon"
                          onClick={() => moveItem(index, 1)}
                          disabled={index === items.length - 1}
                          title={`Move line item ${index + 1} down`}
                          aria-label={`Move line item ${index + 1} down`}
                        >
                          <ChevronDown size={15} />
                        </button>
                        <button
                          type="button"
                          className="button button--danger button--icon"
                          onClick={() => removeItem(item.id)}
                          title={items.length === 1 ? `Clear line item ${index + 1}` : `Remove line item ${index + 1}`}
                          aria-label={`Remove line item ${index + 1}`}
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                      {tracked ? (
                        <div className="field field--full serial-line" data-blocked={serialBlocked && item.serials.length === 0 ? 'true' : undefined}>
                          <SerialChips
                            value={item.serials}
                            onChange={(next) => setLineSerials(item.id, next)}
                            productId={Number(item.productId) || null}
                            mode={voucherType === 'purchase' ? 'purchase' : 'sales'}
                            idPrefix={`invoice-line-${item.id}`}
                            onPickFromStock={voucherType === 'sales' ? () => setPickerItemId(item.id) : undefined}
                          />
                          {item.serials.length === 0 ? (
                            <div
                              className={serialBlocked ? 'form-error stock-shortage' : 'field-warning field-warning--action'}
                              role={serialBlocked ? 'alert' : 'status'}
                            >
                              {voucherType === 'purchase' ? (
                                <span>This product is serial tracked — scan or add at least one serial before saving.</span>
                              ) : (
                                <>
                                  <span>Add a serial number to bill this product. Not in stock yet? Add the serials to stock first.</span>
                                  <button
                                    type="button"
                                    className="button button--ghost button--small serial-line__stock-action"
                                    onClick={() => openStockUpdateModal({ productId: Number(item.productId), quantity: 1 })}
                                  >
                                    <Boxes size={15} aria-hidden="true" />
                                    Add serials to stock
                                  </button>
                                </>
                              )}
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="field field--full">
                        <label htmlFor={`invoice-description-${item.id}`}>Description (optional)</label>
                        {/* One row, resizable: an optional note used to open at two rows and
                            take up more of the line item than the fields that price it. */}
                        <RichTextEditor
                          id={`invoice-description-${item.id}`}
                          value={item.description}
                          onChange={(html) => updateItem(item.id, 'description', html)}
                          placeholder={tracked ? 'Condition, box number, or item notes' : 'Serial number, specs, warranty, or item notes'}
                        />
                      </div>
                    </div>
                  );
                })}
                <div className="line-items__add-row">
                  <button
                    type="button"
                    className="button button--secondary"
                    onClick={addItem}
                    disabled={products.length === 0}
                    title="Add line item"
                    aria-label="Add line item"
                  >
                    <Plus size={15} aria-hidden="true" />
                    Add line item
                  </button>
                </div>
              </div>
            ) : null}

            {/* TCS sits by the line items, not under Advanced options: a company that
                has switched TCS on must see it on every sales invoice and quotation. */}
            {tcsVisible ? (
              <div className="field-grid" data-testid="tcs-block">
                <TcsFields
                  idPrefix="invoice"
                  form={tcsForm}
                  onChange={(next) => { setTcsNotice(''); setTcsForm(next); }}
                  sections={tcsSections}
                  section={tcsSection}
                  buyer={selectedLedger}
                  previewAmount={tcsPreviewAmount}
                  currencyCode={activeCurrencyCode}
                  notice={tcsNotice}
                  totalAmount={projectedTotalAmount}
                  invoiceValue={projectedTotalAmount - (tcsPreviewAmount ?? 0)}
                />
              </div>
            ) : null}

            {stockShortage ? (
              <div className="form-error stock-shortage" role="alert" data-testid="stock-shortage">
                <p style={{ margin: 0 }}>
                  Only {stockShortage.available} of {stockShortage.productName} in stock, and this invoice needs {stockShortage.required}.
                  Add the missing stock and your invoice stays as you filled it in.
                  If you don&apos;t keep count of stock for this item, edit it in Products &amp; Stock and turn off stock counting instead.
                </p>
                <button
                  type="button"
                  className="button button--secondary"
                  data-tour="add-stock"
                  onClick={() => {
                    setError('');
                    openStockUpdateModal({ productId: stockShortage.productId, quantity: missingQuantity(stockShortage) });
                  }}
                >
                  <Boxes size={15} aria-hidden="true" />
                  Add stock for {stockShortage.productName}
                </button>
              </div>
            ) : null}

            {hasTotalsBlock ? (
              <ComposerTotals
                mode={discountMode}
                currencyCode={activeCurrencyCode}
                subtotal={billSubtotal}
                discount={{
                  open: billDiscountOpen || invoiceDiscountValue.trim() !== '',
                  type: invoiceDiscountType,
                  value: invoiceDiscountValue,
                  amount: billDiscountShown,
                  invalid: billProblem !== null,
                  validity: billProblem ? (fieldProblemMessage(billProblem, billSubtotalText) ?? 'Check the discount') : '',
                  error: (
                    <FieldError
                      id={BILL_DISCOUNT_ID}
                      errors={fieldErrors.errors}
                      text={billProblem ? fieldProblemMessage(billProblem, billSubtotalText) : null}
                    />
                  ),
                  onOpen: openBillDiscount,
                  onTypeChange: (type) => {
                    setInvoiceDiscountType(type);
                    updateInvoiceComposerPrefs({ invoiceDiscountType: type });
                  },
                  onValueChange: (value) => {
                    setInvoiceDiscountValue(value);
                    // Typed over: the copy's discount is no longer the one the note names.
                    setCopiedAfterGst((current) => (current?.cut ? { ...current, cut: null } : current));
                  },
                  inputRef: billDiscountInputRef,
                }}
                taxableAmount={totals.taxableAmount}
                gstRows={composerInterstateSupply
                  ? [{ label: 'IGST', amount: gstHeads(totals.taxAmount, true).igstAmount }]
                  : [
                    { label: 'CGST', amount: gstHeads(totals.taxAmount, false).cgstAmount },
                    { label: 'SGST', amount: gstHeads(totals.taxAmount, false).sgstAmount },
                  ]}
                tcs={tcsSection && tcsPreviewAmount !== undefined
                  ? { label: tcsLabel(effectiveTcsRate(tcsForm, tcsSection, selectedLedger), tcsSection.section_ref), amount: tcsPreviewAmount }
                  : null}
                roundOff={applyRoundOff ? roundOffPreviewAmount : null}
                total={projectedTotalAmount}
                hint={discountMode === 'before_tax' && !billProblem && billDiscountShown > 0
                  ? billDiscountHint(totalLines.map((line) => line.gstRate))
                  : null}
                note={savedAfterGst ? {
                  text: oldDocumentNote(isQuote ? 'quotation' : 'invoice', discountMode === 'before_tax', {
                    from: formatCurrency(afterGstTotal, activeCurrencyCode),
                    to: formatCurrency(beforeGstTotal, activeCurrencyCode),
                  }),
                  action: discountMode === 'after_tax'
                    ? { label: 'Take the discount before GST instead', onClick: () => setDiscountMode('before_tax') }
                    : { label: 'Keep it after GST', onClick: () => setDiscountMode('after_tax') },
                } : copiedAfterGst && discountMode === 'before_tax' ? {
                  text: copiedDocumentNote(
                    copiedAfterGst.source,
                    formatCurrency(copiedAfterGst.total, activeCurrencyCode),
                    formatCurrency(projectedTotalAmount, activeCurrencyCode),
                    copiedAfterGst.cut ? {
                      was: formatCurrency(copiedAfterGst.cut.was, activeCurrencyCode),
                      now: formatCurrency(copiedAfterGst.cut.now, activeCurrencyCode),
                    } : undefined,
                  ),
                } : null}
              />
            ) : null}

            <div className="button-row">
              {editingInvoiceId ? (
                <button type="button" className="button button--secondary" onClick={resetInvoiceForm} title="Cancel invoice edit" aria-label="Cancel invoice edit">
                  Cancel edit
                </button>
              ) : null}
              {editingQuotation || conversion || challanConversion ? (
                <button
                  type="button"
                  className="button button--secondary"
                  onClick={() => {
                    resetInvoiceForm();
                    clearQuotationParams();
                    setVoucherType(forcedVoucherType ?? 'sales');
                  }}
                >
                  {conversion || challanConversion ? 'Cancel conversion' : 'Cancel edit'}
                </button>
              ) : null}
              <div className="composer-submit" ref={composerBarRef}>
                {/* Tapping the strip goes back to the first problem. The fields keep their
                    own messages, so it needs no keyboard stop of its own. */}
                {submitReason ? <p className="form-error composer-submit__reason" role="alert" onClick={revealFirstProblem}>{submitReason}</p> : null}
                <span className="composer-submit__total">{totalBarLabel(formatCurrency(projectedTotalAmount, activeCurrencyCode))}</span>
              {voucherType === 'payment' ? (
                <button className="button button--primary" disabled={submitting} title="Create payment voucher" aria-label="Create payment voucher">
                  {submitting ? 'Creating payment...' : 'Create payment voucher'}
                </button>
              ) : voucherType === 'receipt' ? (
                <button className="button button--primary" title="Record receipt" aria-label="Record receipt">
                  Record receipt
                </button>
              ) : isQuote ? (
                <button className="button button--primary" disabled={submitting}>
                  {submitting ? 'Saving...' : `${editingQuotation ? 'Update' : 'Create'} ${documentName}`}
                </button>
              ) : (
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  {(!editingInvoiceId || editingInvoiceStatus === 'draft') && !conversion && !challanConversion ? (
                    <button
                      type="submit"
                      className="button button--secondary"
                      disabled={submitting}
                      onClick={() => { submitAsDraftRef.current = true; }}
                      title="Save as draft without consuming invoice number or stock"
                    >
                      Save as Draft
                    </button>
                  ) : null}
                  <button
                    type="submit"
                    data-tour="create-invoice"
                    className="button button--primary"
                    disabled={submitting}
                    onClick={() => { submitAsDraftRef.current = false; }}
                    title={editingInvoiceId ? (editingInvoiceStatus === 'draft' ? 'Finalize & Issue' : 'Update invoice') : 'Create invoice'}
                    aria-label={editingInvoiceId ? (editingInvoiceStatus === 'draft' ? 'Finalize & Issue' : 'Update invoice') : 'Create invoice'}
                  >
                    {submitting
                      ? (editingInvoiceId ? 'Saving...' : 'Creating invoice...')
                      : editingInvoiceId
                        ? (editingInvoiceStatus === 'draft' ? 'Finalize & Issue' : 'Update invoice')
                        : 'Create invoice'}
                  </button>
                </div>
              )}
              </div>
            </div>
          </form>
        </article>

      </section>

      <LedgerQuickCreateModal voucherType={voucherType} />

      {previewInvoice ? (
        <InvoicePreview
          invoice={previewInvoice}
          onClose={() => setPreviewInvoice(null)}
          onError={(msg) => setError(msg)}
          onPaymentRecorded={(message) => {
            setSuccess(message);
            refreshInvoicesAfterMutation();
          }}
        />
      ) : null}

      {previewQuotation ? (
        <QuotationPreview
          quotation={previewQuotation}
          onClose={() => setPreviewQuotation(null)}
          onError={(msg) => setError(msg)}
        />
      ) : null}

      <ProductQuickCreateModal countsStockByDefault={countsStockByDefault(products)} />

      <StockUpdateModal />

      {pickerItem && pickerProduct ? (
        <SerialPickerModal
          productId={pickerProduct.id}
          productName={pickerProduct.name}
          selected={pickerItem.serials}
          onCancel={() => setPickerItemId(null)}
          onAddStock={() => {
            setPickerItemId(null);
            openStockUpdateModal({ productId: pickerProduct.id, quantity: 1 });
          }}
          onConfirm={(serials) => {
            setLineSerials(pickerItem.id, serials);
            setPickerItemId(null);
          }}
        />
      ) : null}

      {showReceiptModal && selectedLedgerId ? (
        <ReceiptModal
          ledgerId={Number(selectedLedgerId)}
          ledgerName={selectedLedger?.name || `Ledger #${selectedLedgerId}`}
          currencyCode={activeCurrencyCode}
          onClose={() => setShowReceiptModal(false)}
          onSuccess={(message) => {
            setSuccess(message);
            setShowReceiptModal(false);
            resetInvoiceForm();
            refreshInvoicesAfterMutation();
          }}
          onError={(message) => setError(message)}
        />
      ) : null}
    </div>
  );
}
