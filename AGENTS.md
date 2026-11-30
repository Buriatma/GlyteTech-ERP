# Notes for AI coding agents

This file is for AI coding agents (Claude Code, Codex, Cursor, Copilot, Gemini, Antigravity, and others) working on **GlyteTech-ERP** (formerly Simple Invoicing).

## Project Overview & Stack

**GlyteTech-ERP** is a full-featured GST Billing, POS, Inventory, Purchase, Repair/Job-Sheet, and Double-Entry Accounting ERP.

- **`backend/`**: FastAPI + SQLAlchemy on PostgreSQL (Neon DB). Entry point: `backend/app_main.py`. Python virtualenv: `backend/.venv`.
- **`frontend/`**: React + TypeScript + Vite + TanStack Query + Zustand + Lucide icons (`package.json` name: `glytetech-erp-frontend`).
- **`guide/`**: VitePress user guide.

[CONTRIBUTING.md](CONTRIBUTING.md) has the initial environment setup details.

---

## Architecture & Key Modules

### Backend (`backend/src/`)
- **Sales & Billing (`api/routes/`)**: `invoices.py`, `quotations.py`, `delivery_challans.py`, `credit_notes.py`, `eway_bill.py`, `invoice_series.py`, `payments.py`.
- **Purchases & GST (`api/routes/`)**: `purchase_orders.py`, `expenses.py`, `gstr3b.py`, `tds.py`, `tcs_reports.py`, `tax_withholding.py`.
- **Accounting & Banking (`api/routes/`)**: `journal_entries.py` (manual double-entry / contra vouchers), `company_accounts.py` (Cash & Bank accounts, UPI VPA), `ledgers.py`, `financial_years.py`.
- **Repairs, Inventory & BOM (`api/routes/`)**: `job_sheets.py` (device repairs & technician payouts), `bom.py` (manufacturing / produce items), `serials.py`, `inventory.py`, `products.py`, `product_bulk_updates.py`.
- **Users & Access Control (`api/routes/users.py`)**: Roles (`admin`, `manager`, `staff`, `viewer`) with granular per-module permissions. Both `admin` and `manager` roles can manage Cash & Bank accounts.
- **Backups, Email & Integrations**: `backups.py`, `smtp.py`, `email.py`, `email_logs.py`, `api_keys.py`, `oauth.py`, `analytics.py`.

### PDF Rendering & Templates (`backend/src/services/`)
- **`pdf_paper.py`**: Renders HTML to PDF. Caches `_WEASYPRINT_AVAILABLE = False` if WeasyPrint's native libs are missing (e.g. macOS) and falls back to headless Chromium/Thorium (`_render_chromium_bytes`) with parallel `ThreadPoolExecutor` rendering for multi-copy PDFs, and `xhtml2pdf` as secondary fallback.
- **`pdf_templates/glytetech_template.py`**: Primary ERPNext-style invoice/quotation/credit-note template (`glytetech_innovations` green, `glytetech_blue` blue, and custom themes), wired into `share_documents.py`.
- **Important SQLAlchemy model field names** (do not guess alternatives):
  - `CompanyProfile`: `account_number`, `ifsc_code`, `account_name`, `additional_company_info` (not `bank_account_number`, `bank_ifsc`, or `invoice_terms`).
  - `CompanyAccount`: `upi_vpa` (UPI ID lives here, not on `CompanyProfile`).
  - `Product`: `hsn_sac` (not `hsn_code`).
  - `InvoiceItem`: `quantity`, `price` (not `qty`, `rate`).

### Public Share Links (`backend/src/api/routes/public_share.py`)
- Routes: `/s/{token}`, `/s/{token}/pdf`, `/s/{token}/whatsapp`, `/s/{token}/document.html`, `/s/{token}/logo`.
- Template: `backend/src/services/share_templates/share_base.html` — server-rendered with no JS (`script-src 'none'`), styled with the GlyteTech-ERP slate/emerald/cyan palette and GlyteTech "G" monogram.
- Configurable via `SHARE_AD_*` settings in `backend/src/core/config.py`.

### Frontend (`frontend/src/`)
- **Navigation & Routing**: `config/navigation.ts` and `App.tsx`. Accounting uses a sidebar submenu with URL-synced tabs under `/accounting/*` in `pages/AccountingPage.tsx`.
- **User Management**: `pages/settings/UsersPermissionsPage.tsx` (`/settings/users`) provides full user Create / Edit / Delete and permission management.
- **Mobile & PWA Shell**:
  - `public/manifest.webmanifest` and `index.html` (`viewport-fit=cover`, Apple PWA meta tags).
  - `components/Layout.tsx` renders `.mobile-bottom-nav` (Home, Invoices, Repairs, Books, Menu) styled in `styles.css`.
- **API Client (`api/client.ts`)**: Default Axios timeout is `30000ms`; `blob` responses and `/pdf`, `/export`, `/backup` requests automatically use `120000ms`.

---

## Important Rules & Gotchas

1. **No hardcoded colors in `.tsx` files**: `noHardcodedColors.test.ts` fails if hex/rgb color literals appear in `.tsx` files. Put colors in `frontend/src/styles.css` or `.ts` helper/config files.
2. **Frontend tests run in Node with no DOM**: Test pure functions, or render with `renderToString`.
3. **Real DB persistence**: All application data must persist to PostgreSQL (Neon DB); never leave mock-only stubs in production flows.
4. **No GitHub star prompts**: Do not add GitHub star banners or prompts to the UI.

---

## Running & Testing

- **Backend server**:
  `cd backend && .venv/bin/uvicorn app_main:app --host 0.0.0.0 --port 8000`
- **Backend tests** (requires PostgreSQL; see [CONTRIBUTING.md](CONTRIBUTING.md#backend-tests)):
  `cd backend && .venv/bin/python -m pytest tests/ -v`
- **Frontend dev server**:
  `cd frontend && npm run dev -- --host 0.0.0.0 --port 5173` *(if `node`/`npm` is not on `PATH`, prepend `$HOME/.local/node/bin`)*
- **Frontend tests & production build**:
  `cd frontend && npm test -- --run && npm run build`

---

## Before Opening a Pull Request

- Check the issue for an open pull request first. If there is one, pick another issue.
- You do not need to ask to be assigned. Just open the pull request.
- Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`) and a branch such as `fix/<short-description>`.
- Fill in [the pull request template](.github/PULL_REQUEST_TEMPLATE.md) and link the issue with `Closes #<number>`.
- Run all applicable frontend and backend checks after your final edit.
