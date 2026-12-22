import { useEffect, useRef, useState } from 'react';
import { Check, Palette, Trash2, Upload } from 'lucide-react';
import { getApiErrorMessage } from '../api/client';
import { removeSignature, uploadSignature } from '../api/company';
import type { PdfTemplate } from '../types/api';
import { PDF_ACCENT_PRESETS } from '../utils/pdfTemplates';

const TEMPLATE_OPTIONS: Array<{
  id: PdfTemplate;
  name: string;
  subtitle: string;
}> = [
  { id: 'glytetech_innovations', name: 'GlyteTech Inovations', subtitle: 'Emerald green ERPNext-style GST layout' },
  { id: 'glytetech_blue', name: 'GlyteTech', subtitle: 'Royal blue ERPNext-style GST layout' },
  { id: 'tally_classic', name: 'Tally Classic (ERP 9 / Prime)', subtitle: 'Exact Tally Tax Invoice grid, HSN summary & bank block' },
  { id: 'classic_gst', name: 'Classic GST', subtitle: 'Boxed tax grid & HSN summary' },
  { id: 'modern_minimal', name: 'Modern Minimal', subtitle: 'Clean whitespace & accent bar' },
  { id: 'compact_thermal', name: 'Compact Thermal', subtitle: 'Receipt-ready 58mm / 80mm' },
  { id: 'letterhead', name: 'Letterhead', subtitle: 'Full-width branded header' },
  { id: 'custom', name: 'Custom Builder', subtitle: 'Edit title, footer & sections' },
];

const MAX_SIG_BYTES = 100 * 1024;

interface PdfCustomConfig {
  title?: string;
  footer?: string;
  show_logo?: boolean;
  show_gstin?: boolean;
  show_hsn?: boolean;
  show_signature?: boolean;
}

interface PdfTemplatePickerCardProps {
  companyName: string;
  logoUrl: string | null;
  signatureUrl: string | null;
  template: PdfTemplate;
  accentColor: string;
  customConfig?: PdfCustomConfig | null;
  allowGlyteTechTemplates?: boolean;
  onTemplateChange: (template: PdfTemplate) => void;
  onAccentChange: (color: string) => void;
  onSaveTemplate: (template: PdfTemplate, accentColor: string, customConfig?: PdfCustomConfig) => Promise<void>;
  onSignatureChanged: () => void;
}

export default function PdfTemplatePickerCard({
  companyName,
  logoUrl,
  signatureUrl,
  template,
  accentColor,
  customConfig,
  allowGlyteTechTemplates = false,
  onTemplateChange,
  onAccentChange,
  onSaveTemplate,
  onSignatureChanged,
}: PdfTemplatePickerCardProps) {
  const sigInputRef = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingSig, setUploadingSig] = useState(false);
  const [removingSig, setRemovingSig] = useState(false);
  const [status, setStatus] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [customTitle, setCustomTitle] = useState(customConfig?.title || 'TAX INVOICE');
  const [customFooter, setCustomFooter] = useState(customConfig?.footer || 'Thank you for your business!');
  const [showLogo, setShowLogo] = useState(customConfig?.show_logo ?? true);
  const [showGstin, setShowGstin] = useState(customConfig?.show_gstin ?? true);
  const [showHsn, setShowHsn] = useState(customConfig?.show_hsn ?? true);
  const [showSig, setShowSig] = useState(customConfig?.show_signature ?? true);

  useEffect(() => {
    if (!customConfig) return;
    if (customConfig.title !== undefined) setCustomTitle(customConfig.title || 'TAX INVOICE');
    if (customConfig.footer !== undefined) setCustomFooter(customConfig.footer || 'Thank you for your business!');
    if (customConfig.show_logo !== undefined) setShowLogo(Boolean(customConfig.show_logo));
    if (customConfig.show_gstin !== undefined) setShowGstin(Boolean(customConfig.show_gstin));
    if (customConfig.show_hsn !== undefined) setShowHsn(Boolean(customConfig.show_hsn));
    if (customConfig.show_signature !== undefined) setShowSig(Boolean(customConfig.show_signature));
  }, [customConfig]);

  const handleSave = async () => {
    setSaving(true);
    setStatus(null);
    try {
      await onSaveTemplate(template, accentColor, {
        title: customTitle.trim() || 'TAX INVOICE',
        footer: customFooter.trim() || 'Thank you for your business!',
        show_logo: showLogo,
        show_gstin: showGstin,
        show_hsn: showHsn,
        show_signature: showSig,
      });
      setStatus({ type: 'success', text: 'PDF template & custom layout saved.' });
    } catch (err) {
      setStatus({ type: 'error', text: getApiErrorMessage(err, 'Failed to save template settings') });
    } finally {
      setSaving(false);
    }
  };

  const handleSignatureSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/png') && !file.type.startsWith('image/jpeg')) {
      setStatus({ type: 'error', text: 'Signature must be a PNG or JPEG image.' });
      return;
    }
    if (file.size > MAX_SIG_BYTES) {
      setStatus({ type: 'error', text: 'Signature image cannot exceed 100 KB.' });
      return;
    }
    setUploadingSig(true);
    setStatus(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });
      const base64 = dataUrl.split(',')[1] || '';
      await uploadSignature({ data: base64, mime_type: file.type });
      onSignatureChanged();
      setStatus({ type: 'success', text: 'Signature uploaded.' });
    } catch (err) {
      setStatus({ type: 'error', text: getApiErrorMessage(err, 'Failed to upload signature') });
    } finally {
      setUploadingSig(false);
      if (sigInputRef.current) sigInputRef.current.value = '';
    }
  };

  const handleRemoveSignature = async () => {
    setRemovingSig(true);
    setStatus(null);
    try {
      await removeSignature();
      onSignatureChanged();
      setStatus({ type: 'success', text: 'Signature removed.' });
    } catch (err) {
      setStatus({ type: 'error', text: getApiErrorMessage(err, 'Failed to remove signature') });
    } finally {
      setRemovingSig(false);
    }
  };

  return (
    <article className="panel" style={{ gridColumn: '1 / -1' }}>
      <div className="panel__header">
        <div>
          <p className="eyebrow">PDF Template Studio</p>
          <h3 className="nav-panel__title">Invoice Layout, Accent & Signature</h3>
        </div>
        <button type="button" className="button button--primary" onClick={handleSave} disabled={saving}>
          {saving ? 'Saving…' : 'Save Template'}
        </button>
      </div>

      {status && (
        <div
          className={status.type === 'error' ? 'field-error field-error--block' : 'status-banner status-banner--success'}
          style={{ marginBottom: '12px' }}
        >
          {status.text}
        </div>
      )}

      <div className="template-studio-grid">
        <div className="template-studio-controls">
          <div className="template-picker-grid">
            {TEMPLATE_OPTIONS.filter(
              (opt) => allowGlyteTechTemplates || (opt.id !== 'glytetech_innovations' && opt.id !== 'glytetech_blue'),
            ).map((opt) => {
              const active = template === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onTemplateChange(opt.id)}
                  className={`template-option-card${active ? ' template-option-card--active' : ''}`}
                  style={active ? { borderColor: accentColor } : undefined}
                >
                  <div className="template-option-card__top">
                    <span className="template-option-card__name">{opt.name}</span>
                    {active && (
                      <span className="template-option-card__check" style={{ background: accentColor }}>
                        <Check size={12} />
                      </span>
                    )}
                  </div>
                  <span className="template-option-card__sub">{opt.subtitle}</span>
                </button>
              );
            })}
          </div>

          <div className="template-accent-row">
            <span className="template-accent-row__label">
              <Palette size={15} /> Accent Color
            </span>
            <div className="template-accent-swatches">
              {PDF_ACCENT_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Select accent ${hex}`}
                  onClick={() => onAccentChange(hex)}
                  className={`accent-swatch${accentColor.toLowerCase() === hex ? ' accent-swatch--active' : ''}`}
                  style={{ background: hex }}
                />
              ))}
              <input
                type="color"
                aria-label="Custom accent color"
                value={accentColor}
                onChange={(e) => onAccentChange(e.target.value)}
                className="accent-color-input"
              />
            </div>
          </div>

          <div className="template-signature-box">
            <div style={{ width: '100%' }}>
              <strong style={{ fontSize: '0.88rem' }}>Customize Your Own Template</strong>
              <div className="field-grid" style={{ marginTop: '8px' }}>
                <div className="field">
                  <label htmlFor="tpl-custom-title">Document Title</label>
                  <input
                    id="tpl-custom-title"
                    value={customTitle}
                    onChange={(e) => setCustomTitle(e.target.value)}
                    placeholder="TAX INVOICE"
                  />
                </div>
                <div className="field">
                  <label htmlFor="tpl-custom-footer">Footer Note</label>
                  <input
                    id="tpl-custom-footer"
                    value={customFooter}
                    onChange={(e) => setCustomFooter(e.target.value)}
                    placeholder="Thank you for your business!"
                  />
                </div>
              </div>
              <div className="permissions-row__actions" style={{ marginTop: '8px' }}>
                <label className="perm-chip"><input type="checkbox" checked={showLogo} onChange={(e) => setShowLogo(e.target.checked)} /> Logo</label>
                <label className="perm-chip"><input type="checkbox" checked={showGstin} onChange={(e) => setShowGstin(e.target.checked)} /> GSTIN</label>
                <label className="perm-chip"><input type="checkbox" checked={showHsn} onChange={(e) => setShowHsn(e.target.checked)} /> HSN/SAC</label>
                <label className="perm-chip"><input type="checkbox" checked={showSig} onChange={(e) => setShowSig(e.target.checked)} /> Signature</label>
              </div>
            </div>
          </div>

          <div className="template-signature-box">
            <div>
              <strong style={{ fontSize: '0.88rem' }}>Authorised Signature / Footer Stamp</strong>
              <p className="field-hint" style={{ margin: '2px 0 0' }}>
                PNG or JPEG (max 100 KB) printed at the bottom-right of your invoices.
              </p>
            </div>
            <div className="button-row" style={{ alignItems: 'center', gap: '8px' }}>
              {signatureUrl && (
                <img
                  src={signatureUrl}
                  alt="Signature preview"
                  className="template-sig-thumb"
                />
              )}
              <input
                ref={sigInputRef}
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleSignatureSelect}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                className="button button--ghost"
                onClick={() => sigInputRef.current?.click()}
                disabled={uploadingSig}
              >
                <Upload size={14} /> {uploadingSig ? 'Uploading…' : signatureUrl ? 'Change' : 'Upload Signature'}
              </button>
              {signatureUrl && (
                <button
                  type="button"
                  className="button button--ghost button--danger-text"
                  onClick={handleRemoveSignature}
                  disabled={removingSig}
                >
                  <Trash2 size={14} /> {removingSig ? 'Removing…' : 'Remove'}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Live Mini-Preview */}
        <div className="template-preview-shell">
          <div className={`template-mini-sheet template-mini-sheet--${template}`}>
            <div
              className={`template-mini-sheet__header${
                template === 'letterhead'
                  ? ' template-mini-sheet__header--letterhead'
                  : template === 'glytetech_innovations'
                    ? ' template-mini-sheet__header--letterhead template-mini-sheet__header--glytetech-green'
                    : template === 'glytetech_blue'
                      ? ' template-mini-sheet__header--letterhead template-mini-sheet__header--glytetech-blue'
                      : ''
              }`}
              style={
                template === 'letterhead'
                  ? { background: accentColor, padding: '10px 12px', borderRadius: '6px 6px 0 0' }
                  : template === 'glytetech_innovations' || template === 'glytetech_blue'
                    ? { padding: '10px 12px', borderRadius: '6px 6px 0 0' }
                    : template === 'modern_minimal'
                      ? { borderLeft: `4px solid ${accentColor}`, paddingLeft: '10px' }
                      : { borderBottom: `2px solid ${accentColor}`, paddingBottom: '8px' }
              }
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {showLogo && (logoUrl ? (
                  <img src={logoUrl} alt="" className="template-mini-sheet__logo" />
                ) : (
                  <div style={{ width: '24px', height: '24px', borderRadius: '4px', background: accentColor, opacity: 0.2 }} />
                ))}
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.78rem' }}>{companyName || 'Your Company'}</div>
                  {showGstin && <div style={{ fontSize: '0.62rem', opacity: 0.75 }}>GSTIN: 27AABCU9603R1ZM</div>}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800, fontSize: '0.72rem', letterSpacing: '0.04em' }}>{customTitle || 'TAX INVOICE'}</div>
                <div style={{ fontSize: '0.6rem', opacity: 0.75 }}>#INV-2026-0042</div>
              </div>
            </div>

            <div className="template-mini-sheet__table">
              <div className="template-mini-sheet__row template-mini-sheet__row--head" style={{ background: `${accentColor}18`, color: accentColor }}>
                <span>{showHsn ? 'Item / HSN' : 'Item'}</span>
                <span>Qty</span>
                <span>Total</span>
              </div>
              <div className="template-mini-sheet__row">
                <span>{showHsn ? 'Cloud Suite (9983)' : 'Cloud Suite'}</span>
                <span>1</span>
                <span>₹11,800</span>
              </div>
              <div className="template-mini-sheet__row">
                <span>{showHsn ? 'GST Add-on (9983)' : 'GST Add-on'}</span>
                <span>2</span>
                <span>₹4,720</span>
              </div>
            </div>

            <div className="template-mini-sheet__footer">
              <div>
                <div style={{ fontSize: '0.6rem', opacity: 0.65 }}>Grand Total (incl. GST)</div>
                <div style={{ fontWeight: 800, fontSize: '0.88rem', color: accentColor }}>₹16,520.00</div>
                {customFooter && <div style={{ fontSize: '0.56rem', opacity: 0.7, marginTop: '2px' }}>{customFooter}</div>}
              </div>
              {showSig && (
                <div style={{ textAlign: 'right' }}>
                  {signatureUrl ? (
                    <img src={signatureUrl} alt="Sig" style={{ height: '20px', objectFit: 'contain', marginLeft: 'auto' }} />
                  ) : (
                    <div className="template-mini-sheet__sig-line" />
                  )}
                  <div style={{ fontSize: '0.56rem', opacity: 0.65, marginTop: '2px' }}>Authorised Signatory</div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}
