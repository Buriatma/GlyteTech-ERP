import { useEffect, useState, type FormEvent } from 'react';
import ModalCloseButton from '../../../components/ModalCloseButton';
import HsnLookupField from '../../../components/HsnLookupField';
import { searchHsnCodes } from '../../../utils/hsnCodes';
import { useQueryClient } from '@tanstack/react-query';
import api, { getApiErrorMessage } from '../../../api/client';
import { useEscapeClose } from '../../../hooks/useEscapeClose';
import { busyClass, createSubmitGuard, isConnectionOrServerError, SAVE_FAILED_MESSAGE } from '../../../utils/saveFeedback';
import { invoiceQueryKeys } from '../../../features/invoices/queryKeys';
import { useInvoiceComposerStore } from '../../../store/useInvoiceComposerStore';
import type { Product } from '../../../types/api';
import type { ProductFormState } from '../types';
import GstRateSelect from '../../catalogue/GstRateSelect';
import {
  NO_STOCK_SAVED_NOTE,
  NO_STOCK_WARNING,
  hsnProblem,
  plainProductError,
  productFieldProblems,
  revealFieldError,
  shownFieldErrors,
  startsWithNoStock,
  type ProductFieldKey,
} from '../../catalogue/productFormRules';

type ProductQuickCreateModalProps = {
  /**
   * Whether a new product starts with stock counting on: true once the company
   * counts stock for any product (countsStockByDefault). Off for a new company,
   * whose first counted product with 0 in stock would refuse the first invoice.
   */
  countsStockByDefault: boolean;
  open?: boolean;
  onClose?: () => void;
  onCreated?: (product: Product) => void;
};

const UNIT_OPTIONS = ['Pieces', 'Kg', 'g', 'm', 'l', 'Ounce'];
const CUSTOM_UNIT_VALUE = '__custom__';

function RequiredMark() {
  return <span className="required-mark" aria-hidden="true" title="Required">*</span>;
}

export function SerialTrackingHint({ tracked }: { tracked: boolean }) {
  return (
    <>
      {tracked ? (
        <small className="field-warning" role="status">
          You can&apos;t bill this product until you add its serial numbers (on a purchase entry, or with Update stock). Leave this off to bill it now.
        </small>
      ) : null}
      <small className="field-hint">
        Each unit gets its own IMEI or serial number — for phones, appliances, anything with a warranty.
        {!tracked ? ' Receive the units on a purchase entry once the product is saved.' : ''}
      </small>
    </>
  );
}

/* Serial tracking is asked for here and nowhere else in the composer, so it
   rides along locally rather than widening the shared form state. */

function createInitialProductForm(countsStock: boolean): ProductFormState {
  return { name: '', sku: '', hsn_sac: '', price: '', gst_rate: '', unit: 'Pieces', allow_decimal: false, maintain_inventory: countsStock, track_serials: false, initial_quantity: '' };
}

export default function ProductQuickCreateModal({ countsStockByDefault, open, onClose, onCreated }: ProductQuickCreateModalProps) {
  const queryClient = useQueryClient();
  const storeShow = useInvoiceComposerStore((state) => state.showProductCreateModal);
  const storeClose = useInvoiceComposerStore((state) => state.closeProductCreateModal);
  const showProductCreateModal = open !== undefined ? open : storeShow;
  const closeProductCreateModal = onClose ?? storeClose;
  const setFeedbackError = useInvoiceComposerStore((state) => state.setFeedbackError);
  const setFeedbackSuccess = useInvoiceComposerStore((state) => state.setFeedbackSuccess);
  const productCreateName = useInvoiceComposerStore((state) => state.productCreateName);
  const setCreatedProduct = useInvoiceComposerStore((state) => state.setCreatedProduct);
  const [productForm, setProductForm] = useState<ProductFormState>(() => createInitialProductForm(countsStockByDefault));
  const [productSubmitting, setProductSubmitting] = useState(false);
  // Claimed before the first await, so a second tap cannot create a second
  // product. Released when the sheet opens again, never on the success path.
  const [submitGuard] = useState(createSubmitGuard);
  // A network failure or a 5xx, shown under Save with the typed values kept.
  const [saveFailed, setSaveFailed] = useState(false);

  useEffect(() => {
    if (showProductCreateModal && productCreateName) {
      setProductForm((form) => ({ ...form, name: productCreateName }));
    }
  }, [showProductCreateModal, productCreateName]);

  /* Set on opening only, so a later change to the product list never flips the
     box under the user's hand. */
  useEffect(() => {
    if (showProductCreateModal) {
      submitGuard.release();
      setSaveFailed(false);
      setProductForm((form) => ({ ...form, maintain_inventory: countsStockByDefault || form.track_serials }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showProductCreateModal]);

  /* Stock is only counted here for a plain tracked product: serials are received
     on a purchase entry, and an untracked product has no stock to open with. */
  const asksOpeningStock = productForm.maintain_inventory && !productForm.track_serials;
  const openingQuantity = asksOpeningStock ? Number(productForm.initial_quantity || 0) : 0;
  /* Opening stock starts empty, not 0, and must be answered while stock is
     tracked: a prefilled 0 got saved unnoticed, and the first invoice then
     failed on stock. 0 stays allowed, with the warning. */
  const openingStockAnswered = productForm.initial_quantity.trim() !== '';
  const noOpeningStock = openingStockAnswered && !productForm.track_serials && startsWithNoStock(productForm.maintain_inventory, openingQuantity);
  // The fields a save was refused for, and the id to bring into view after that render.
  const [flagged, setFlagged] = useState<ProductFieldKey[]>([]);
  const [reveal, setReveal] = useState<{ id: string } | null>(null);
  const fieldProblems = productFieldProblems({
    name: productForm.name,
    price: productForm.price,
    gstRate: productForm.gst_rate,
    priceNoun: 'unit price',
    stockMissing: asksOpeningStock && !openingStockAnswered,
  });
  const fieldErrors = shownFieldErrors(flagged, fieldProblems);
  const FIELD_IDS: Record<ProductFieldKey, string> = {
    name: 'modal-product-name',
    price: 'modal-product-price',
    gst: 'modal-product-gst-rate',
    stock: 'modal-product-opening-stock',
  };
  const errorProps = (key: ProductFieldKey) =>
    fieldErrors[key] ? { 'aria-invalid': true as const, 'aria-describedby': `${FIELD_IDS[key]}-error` } : {};
  const fieldError = (key: ProductFieldKey) =>
    fieldErrors[key] ? (
      <p className="field-error field-error--block" id={`${FIELD_IDS[key]}-error`} role="alert">
        {fieldErrors[key]}
      </p>
    ) : null;

  useEffect(() => {
    if (reveal) revealFieldError(reveal.id);
  }, [reveal]);

  useEscapeClose(() => {
    if (showProductCreateModal) {
      closeProductCreateModal();
    }
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitGuard.busy) return;
    setSaveFailed(false);

    const missing = Object.keys(fieldProblems) as ProductFieldKey[];
    if (missing.length > 0) {
      setFlagged(missing);
      setFeedbackError('');
      setReveal({ id: FIELD_IDS[missing[0]] });
      return;
    }
    setFlagged([]);

    const hsnError = hsnProblem(productForm.hsn_sac);
    if (hsnError) {
      setFeedbackError(hsnError);
      return;
    }
    if (asksOpeningStock && (Number.isNaN(openingQuantity) || openingQuantity < 0)) {
      setFeedbackError('Opening stock cannot be negative.');
      return;
    }

    if (!submitGuard.claim()) return;
    try {
      setProductSubmitting(true);
      setFeedbackError('');

      const payload = {
        name: productForm.name.trim(),
        sku: productForm.sku.trim().toUpperCase(),
        hsn_sac: productForm.hsn_sac.trim(),
        price: Number(productForm.price),
        gst_rate: Number(productForm.gst_rate),
        unit: productForm.unit.trim() || 'Pieces',
        allow_decimal: productForm.allow_decimal,
        maintain_inventory: productForm.maintain_inventory,
        track_serials: productForm.track_serials,
        initial_quantity: openingQuantity,
      };

      const created = await api.post<Product>('/products/', payload);
      setProductForm(createInitialProductForm(countsStockByDefault));
      closeProductCreateModal();
      const notes = [created.data.hsn_warning, noOpeningStock ? NO_STOCK_SAVED_NOTE : null].filter(Boolean);
      if (onCreated) {
        onCreated(created.data);
      } else {
        setCreatedProduct(created.data);
      }
      setFeedbackSuccess(`Product created and added.${notes.length ? ` ${notes.join(' ')}` : ''}`);
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.all });
      await queryClient.invalidateQueries({ queryKey: invoiceQueryKeys.products });
    } catch (err) {
      submitGuard.release();
      if (isConnectionOrServerError(err)) {
        setSaveFailed(true);
      } else {
        setFeedbackError(plainProductError(getApiErrorMessage(err, 'Unable to create product')));
      }
    } finally {
      setProductSubmitting(false);
    }
  }

  if (!showProductCreateModal) {
    return null;
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="product-modal-title">
      <div className="modal-panel">
        <div className="panel__header">
          <div>
            <p className="eyebrow">Quick add</p>
            <h2 id="product-modal-title" className="nav-panel__title">Create product</h2>
          </div>
          {/* Save sits in the pinned header so it is visible at any scroll depth,
              and the walkthrough can always highlight it. */}
          <div className="panel__header-actions">
            <button
              type="submit"
              form="product-quick-create-form"
              data-tour="save-product"
              className={`button button--primary${busyClass(productSubmitting)}`}
              disabled={productSubmitting}
              aria-busy={productSubmitting || undefined}
              aria-describedby={saveFailed ? 'product-quick-create-save-failed' : undefined}
              title="Save product"
              aria-label="Save product"
            >
              {productSubmitting ? 'Saving…' : 'Save'}
            </button>
            <ModalCloseButton onClick={closeProductCreateModal} label="Close create product" disabled={productSubmitting} />
          </div>
        </div>
        {saveFailed ? (
          <p className="field-error save-failed" id="product-quick-create-save-failed" role="alert">{SAVE_FAILED_MESSAGE}</p>
        ) : null}

        <form id="product-quick-create-form" className="stack" onSubmit={handleSubmit} noValidate>
          {/* Nothing can be changed while the save is on its way. */}
          <fieldset className="fieldset-contents" disabled={productSubmitting}>
          <div className="field">
            <label htmlFor="modal-product-name">Product name <RequiredMark /></label>
            <input
              id="modal-product-name"
              className="input"
              value={productForm.name}
              onChange={(event) => setProductForm((current) => ({ ...current, name: event.target.value }))}
              placeholder="e.g., Widget Pro"
              required
              {...errorProps('name')}
            />
            {fieldError('name')}
          </div>
          <div className="field">
            <label htmlFor="modal-product-sku">SKU (optional)</label>
            <input
              id="modal-product-sku"
              className="input"
              value={productForm.sku}
              onChange={(event) => setProductForm((current) => ({ ...current, sku: event.target.value }))}
              placeholder="Leave blank to make one from the name"
            />
          </div>
          <div className="field">
            <label htmlFor="modal-product-hsn-sac">HSN/SAC</label>
            <input
              id="modal-product-hsn-sac"
              className="input"
              value={productForm.hsn_sac}
              onChange={(event) => {
                const val = event.target.value;
                const exact = val.trim().length >= 4 ? searchHsnCodes(val.trim()).find((c) => c.code === val.trim()) : undefined;
                setProductForm((current) => ({
                  ...current,
                  hsn_sac: val,
                  gst_rate: exact && current.gst_rate === '' ? String(exact.gstRate) : current.gst_rate,
                }));
              }}
              placeholder="8471 or 9983"
            />
            {productForm.hsn_sac.trim().length >= 4 ? (() => {
              const exact = searchHsnCodes(productForm.hsn_sac.trim()).find((c) => c.code === productForm.hsn_sac.trim());
              return exact ? (
                <small className="field-hint">HSN {exact.code}: {exact.description} ({exact.gstRate}% GST)</small>
              ) : null;
            })() : null}
            <HsnLookupField
              onSelect={(entry) =>
                setProductForm((current) => ({
                  ...current,
                  hsn_sac: entry.code,
                  gst_rate: String(entry.gstRate),
                }))
              }
            />
          </div>
          <div className="field">
            <label htmlFor="modal-product-price">Unit price <RequiredMark /></label>
            <input
              id="modal-product-price"
              className="input"
              type="number"
              step="0.01"
              min="0"
              value={productForm.price}
              onChange={(event) => setProductForm((current) => ({ ...current, price: event.target.value }))}
              placeholder="0.00"
              required
              {...errorProps('price')}
            />
            {fieldError('price')}
          </div>
          <div className="field">
            <label htmlFor="modal-product-gst-rate">GST % <RequiredMark /></label>
            <GstRateSelect id="modal-product-gst-rate" value={productForm.gst_rate} onChange={(rate) => setProductForm((current) => ({ ...current, gst_rate: rate }))} error={fieldErrors.gst} />
          </div>
          <div className="field field--full" style={{ marginBottom: 0 }}>
            <label htmlFor="modal-product-maintain-inventory" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: 0 }}>
              <input
                id="modal-product-maintain-inventory"
                type="checkbox"
                aria-describedby="modal-product-inventory-hint"
                checked={productForm.maintain_inventory}
                disabled={productForm.track_serials}
                onChange={(event) => setProductForm((current) => ({ ...current, maintain_inventory: event.target.checked }))}
              />
              Maintain inventory for this product
            </label>
            <small className="field-hint" id="modal-product-inventory-hint">
              {countsStockByDefault
                ? 'Starts on because this company already counts stock. '
                : 'Starts off because this company does not count stock yet. '}
              {productForm.track_serials
                ? 'Always on while serial numbers are tracked — every serial is a unit of stock.'
                : productForm.maintain_inventory
                  ? 'On: a counted item can only be sold while it is in stock. Untick this for services and anything you do not count.'
                  : 'Off: you can bill this item in any quantity. Tick it to keep count of how many you have.'}
            </small>
          </div>
          {asksOpeningStock ? (
            <div className="field">
              <label htmlFor="modal-product-opening-stock">Opening stock <RequiredMark /></label>
              <input
                id="modal-product-opening-stock"
                className="input"
                type="number"
                min="0"
                step={productForm.allow_decimal ? '0.001' : '1'}
                value={productForm.initial_quantity}
                onChange={(event) => setProductForm((current) => ({ ...current, initial_quantity: event.target.value }))}
                placeholder="How many you have now"
                required
                {...errorProps('stock')}
              />
              {fieldError('stock')}
              {noOpeningStock
                ? <small className="field-warning" role="status">{NO_STOCK_WARNING}</small>
                : <small className="field-hint">An invoice can only sell what is in stock.</small>}
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="modal-product-unit">Unit</label>
            <select
              id="modal-product-unit"
              className="input"
              value={UNIT_OPTIONS.includes(productForm.unit) ? productForm.unit : CUSTOM_UNIT_VALUE}
              onChange={(event) => {
                const value = event.target.value;
                setProductForm((current) => ({
                  ...current,
                  unit: value === CUSTOM_UNIT_VALUE ? '' : value,
                }));
              }}
            >
              {UNIT_OPTIONS.map((unitOption) => (
                <option key={unitOption} value={unitOption}>{unitOption}</option>
              ))}
              <option value={CUSTOM_UNIT_VALUE}>Other (custom)</option>
            </select>
          </div>
          {UNIT_OPTIONS.includes(productForm.unit) ? null : (
            <div className="field">
              <label htmlFor="modal-product-custom-unit">Custom unit <RequiredMark /></label>
              <input
                id="modal-product-custom-unit"
                className="input"
                value={productForm.unit}
                onChange={(event) => setProductForm((current) => ({ ...current, unit: event.target.value }))}
                placeholder="e.g. cm, ml, pack"
                required
              />
            </div>
          )}
          <div className="field field--full" style={{ marginBottom: 0 }}>
            <label htmlFor="modal-product-allow-decimal" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: 0 }}>
              <input
                id="modal-product-allow-decimal"
                type="checkbox"
                checked={productForm.allow_decimal}
                disabled={productForm.track_serials}
                onChange={(event) => setProductForm((current) => ({ ...current, allow_decimal: event.target.checked }))}
              />
              Allow decimal quantity
            </label>
            <small className="field-hint">
              {productForm.track_serials
                ? 'Not available while serial numbers are tracked — half a serial number does not exist.'
                : 'Enable this for fractional stock units like Kg or l.'}
            </small>
          </div>
          <div className="field field--full" style={{ marginBottom: 0 }}>
            <label htmlFor="modal-product-track-serials" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: 0 }}>
              <input
                id="modal-product-track-serials"
                type="checkbox"
                checked={productForm.track_serials}
                onChange={(event) => setProductForm((current) => ({
                  ...current,
                  track_serials: event.target.checked,
                  allow_decimal: event.target.checked ? false : current.allow_decimal,
                  maintain_inventory: event.target.checked ? true : current.maintain_inventory,
                }))}
              />
              Track serial numbers / IMEI
            </label>
            <SerialTrackingHint tracked={productForm.track_serials} />
          </div>
          </fieldset>
        </form>
      </div>
    </div>
  );
}
