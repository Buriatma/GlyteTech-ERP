<div align="center">

<img src="frontend/public/logo.webp" alt="GlyteTech-ERP logo" width="96" height="96">

# GlyteTech-ERP

**Full-Stack GST Billing, POS, Inventory, Repair Job Sheets & Double-Entry Accounting ERP**

Engineered by **[GlyteTech](https://glyte.tech)** — built for Indian businesses, IT & CCTV integrators, repair centres, traders, and manufacturers.

**[Live App](https://books.glyte.tech)** · **[Website](https://glyte.tech)** · **[Support Email](mailto:info@glyte.tech)** · **[Phone / WhatsApp](tel:+9188799839393)** (`+91 88799839393`)

[![Backend: FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi)](https://fastapi.tiangolo.com/)
[![Frontend: React + TypeScript](https://img.shields.io/badge/Frontend-React_TypeScript-3178C6?logo=react)](https://react.dev/)
[![Database: PostgreSQL / Neon](https://img.shields.io/badge/Database-PostgreSQL-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)

</div>

---

## Table of Contents

- [Key Features](#key-features)
- [Architecture & Project Structure](#architecture--project-structure)
- [Tech Stack](#tech-stack)
- [Quick Start & Deployment](#quick-start--deployment)
  - [Option 1: Docker (Recommended for VPS & Production)](#option-1-docker-setup)
  - [Option 2: Bare-Metal (Linux / macOS)](#option-2-bare-metal-setup)
  - [Option 3: 100% Offline / Local LAN Mode](#option-3-100-offline--local-lan-setup)
- [Environment Configuration](#environment-configuration)
- [Testing & Verification](#testing--verification)
- [API, MCP & Integrations](#api-mcp--integrations)

---

## Key Features

### 1. GST Billing, POS & Sales Workflow
- **Sales & Purchase Invoices** — Drag-and-drop and up/down line reordering, per-line & bill-level discounts, rich-text item descriptions, automatic CGST/SGST/IGST & round-off calculation, cancel/restore/duplicate, and quick table actions.
- **Quotations & Proforma Invoices** — Dedicated numbering series and 1-click conversion into tax invoices.
- **Delivery Challans** — Track dispatched goods with 1-click conversion to invoices.
- **Credit & Debit Notes** — Linked invoice adjustments with automatic stock and ledger reversals.
- **Custom Invoice Series & Financial Years** — Multi-prefix numbering (`INV-2026-27/...`) with financial year rollover support.
- **E-Way Bill JSON** — Generate GSTN-ready E-Way Bill JSON payloads directly from invoices and challans.

### 2. Branded PDF Templates & Public Share Links
- **ERPNext-Style & Thermal PDFs** — GlyteTech Green (`glytetech_innovations`), GlyteTech Blue (`glytetech_blue`), Custom Accent, Classic GST, and 58mm/80mm Thermal POS receipts.
- **High-Performance Rendering** — WeasyPrint primary engine with headless Chromium/Thorium parallel multi-copy rendering, `xhtml2pdf` fallback, and LRU caching.
- **Public Share Pages (`/s/{token}`)** — Server-rendered, mobile-first share links with live UPI QR payment codes, PDF download, and 1-click WhatsApp sharing (`script-src 'none'`).

### 3. GST Compliance & Tax Reporting
- **GSTR-1** — Built-in validation and GSTN-compliant JSON, CSV, and PDF exports (B2B, B2CL, B2CS, CDNR, HSN summary, Document summary).
- **GSTR-2B & ITC Reconciliation** — Match supplier invoices against recorded purchase bills.
- **GSTR-3B Worksheet** — Consolidated outward/inward tax summary worksheet.
- **Tax Ledger, TDS & TCS** — Sales + Purchase tax ledger, TDS tracking, and TCS collected reports.

### 4. Double-Entry Accounting & Banking
- **Financial Statements** — Live Profit & Loss, Trial Balance, Balance Sheet, and Cross-Ledger Day Book.
- **Journal & Contra Vouchers** — Manual double-entry vouchers for cash-to-bank deposits, capital, depreciation, and adjustments.
- **Cash & Bank Accounts** — Manage multiple Cash & Bank accounts with UPI VPAs (`upi_vpa`) for dynamic invoice QR codes.
- **Bank Reconciliation & Expenses** — Import bank statement CSVs, auto-match receipts/expenses, and track categorized business overheads.

### 5. Repair Job Sheets, Inventory & Manufacturing (BOM)
- **Repair / Service Job Sheets** — Track device intake, PIN/pattern/password, accessories, diagnosis, replacement parts, technician commissions/payouts, and printable customer slips.
- **Real-Time Inventory & IMEI/Serial Tracking** — Automatic stock deduction/restoration on invoices, challans, and credit notes, plus per-unit serial/IMEI tracking.
- **Bill of Materials (BOM)** — Define assemblies and manufacture/produce finished goods from raw components.
- **Unified CSV Import & Export** — Bulk import/export Customers, Suppliers, and Products (with HSN/SAC, tax rates, and stock).

### 6. Parties, Reminders & Communications
- **Smart Party Registry** — Auto-decode PAN, State & Party Type from GSTIN (plus live GSTIN lookup when `GSTINCHECK_API_KEY` is configured), separate shipping addresses, and customer/vendor segregations (`Retail`, `Wholesale`, `Enterprise`, `Dealer`, `VIP`).
- **Automated Payment & AMC Reminders** — Background checks for overdue invoices and expiring AMC contracts.
- **Email & WhatsApp Delivery** — Per-company SMTP configuration (`smtp-configs`), platform-level global SMTP fallback (`PLATFORM_SMTP_*`), email delivery logs, and 1-click WhatsApp/`wa.me` sharing.

### 7. Enterprise Administration, Security & Mobile PWA
- **Multi-Company & Granular RBAC** — Manage multiple companies under one login with `Admin`, `Manager`, `Staff`, and `Viewer` roles plus per-module permissions (`/settings/users`).
- **Audit Logs & Backups** — Activity audit trail and 1-click PostgreSQL database backups.
- **Mobile PWA Shell** — Installable Progressive Web App (`manifest.webmanifest`) with adaptive navigation, mobile bottom tab bar, and instant mobile HTML invoice preview.
- **API Keys, OAuth & MCP** — Programmatic REST API (`/docs`), scoped API keys, OAuth consent flow, and built-in MCP server for AI assistants.

---

## Architecture & Project Structure

```text
.
├── backend/                  # FastAPI + SQLAlchemy + PostgreSQL backend
│   ├── app_main.py           # Application entry point & router registration
│   └── src/
│       ├── api/routes/       # REST endpoints (invoices, ledgers, gstr3b, job_sheets, bom, etc.)
│       ├── core/             # Config, security, database, RLS & dependencies
│       ├── models/           # SQLAlchemy ORM models
│       ├── schemas/          # Pydantic request/response schemas
│       └── services/         # PDF rendering, mail, GST exports, reminders, share pages
├── frontend/                 # React 18 + TypeScript + Vite SPA & PWA
│   ├── public/               # Icons, manifest.webmanifest, static assets
│   ├── src/
│   │   ├── api/              # Axios client & typed API modules
│   │   ├── components/       # Shared UI, Layout, mobile nav, PDF/preview components
│   │   ├── config/           # Navigation & app configuration
│   │   ├── pages/            # Route views (Invoices, Accounting, Job Sheets, Settings, etc.)
│   │   └── store/            # Zustand state stores
│   └── tests/                # Vitest unit & SSR component tests
├── guide/                    # VitePress user documentation source
├── docker-compose.yml        # Docker Compose (dev & prod profiles)
└── .github/workflows/        # CI (backend, frontend, e2e) & VPS deploy workflow
```

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | Python 3.11+, FastAPI, SQLAlchemy, Pydantic, Uvicorn, HTTPX |
| **Frontend** | React 18, TypeScript, Vite, TanStack Query, Zustand, Framer Motion, Lucide |
| **Database** | PostgreSQL 15+ (or Neon DB) with Row-Level Security & SQL migrations |
| **PDF Engine** | WeasyPrint / Headless Chromium (`ThreadPoolExecutor` multi-copy) + `xhtml2pdf` fallback |
| **CI / Deploy** | GitHub Actions, Docker Compose, Nginx |

---

## Quick Start & Deployment

Choose the setup that fits your environment:
- [Option 1: Docker Setup](#option-1-docker-setup)
- [Option 2: Bare-Metal Setup](#option-2-bare-metal-setup)
- [Option 3: 100% Offline / Local LAN Setup](#option-3-100-offline--local-lan-setup)

### Option 1: Docker Setup

1. **Clone the repository and configure environment files**
   ```bash
   git clone https://github.com/Buriatma/GlyteTech-ERP.git
   cd GlyteTech-ERP
   cp .env.example .env
   cp backend/.env.example backend/.env.production
   ```
   Update `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` in `.env`, and set `DATABASE_URL` and a strong `SECRET_KEY` in `backend/.env.production`.

2. **Start in Production mode** (PostgreSQL + FastAPI + Nginx Frontend)
   ```bash
   docker compose --profile prod up -d --build
   ```
   - App UI: `http://localhost` (or `http://<your-server-ip>`)
   - Backend API: `http://localhost:8000` (Swagger docs at `/docs`)

3. **Or start in Development mode** (hot-reload on `:5173` & `:8000`)
   ```bash
   cp backend/.env.example backend/.env.development
   docker compose --profile dev up -d --build
   ```

---

### Option 2: Bare-Metal Setup

#### Prerequisites
- **Python 3.11+**, **Node.js 20+**, **PostgreSQL 15+** (or Neon DB)
- **WeasyPrint** system libraries (or **Chromium / Google Chrome** for PDF fallback)

#### 1. Backend
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env.development
# Edit .env.development with DATABASE_URL and SECRET_KEY

uvicorn app_main:app --host 0.0.0.0 --port 8000
```

#### 2. Frontend
```bash
cd frontend
npm ci

# Development
npm run dev -- --host 0.0.0.0 --port 5173

# Production build (serve frontend/dist via Nginx)
npm run build
```

---

### Option 3: 100% Offline / Local LAN Setup

GlyteTech-ERP can run **completely offline** on a single shop PC, Mac, or office server with zero internet dependency:

1. **Use Local PostgreSQL**
   ```bash
   createdb glytetech_erp
   ```
   In `backend/.env.production` (or `.env.development`):
   ```env
   DATABASE_URL=postgresql://postgres:yourpassword@localhost:5432/glytetech_erp
   SECRET_KEY=replace-with-a-long-random-secret
   DEPLOYMENT_MODE=single_tenant
   AUTO_BACKUP_EMAIL_ENABLED=false
   ```

2. **Leave External Integrations Blank**
   - Do not set `GSTINCHECK_API_KEY`, `OAUTH_GOOGLE_*`, or `PLATFORM_SMTP_*` — GSTIN checksum/PAN/state decoding, UPI QR codes, PDF rendering, double-entry accounting, job sheets, and backups all work locally.

3. **Offline PDF Generation**
   - Install WeasyPrint native libraries (on Linux: `libpango-1.0-0 libpangocairo-1.0-0 libgdk-pixbuf2.0-0 libffi-dev`) **or** have Chrome/Chromium installed locally. Logos and UPI QR codes are embedded as `data:` URIs.

4. **Share Across Shop Wi-Fi / LAN**
   - Run backend on `--host 0.0.0.0 --port 8000` and frontend on `--host 0.0.0.0 --port 5173` (or Nginx on port `80`).
   - Open `http://<server-lan-ip>:5173` on any billing counter, tablet, or phone on the same Wi-Fi and use **Add to Home Screen** to install as a PWA.

---

## Environment Configuration

Key variables in `backend/.env.production` / `backend/.env.development`:

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL / Neon connection string |
| `SECRET_KEY` | JWT & session signing secret |
| `DEPLOYMENT_MODE` | `single_tenant` or `multi_tenant` |
| `PLATFORM_SMTP_HOST` / `PORT` / `USER` / `PASSWORD` / `FROM_EMAIL` | Global fallback SMTP when a company hasn't configured its own SMTP |
| `GSTINCHECK_API_KEY` | Optional live GSTIN business name & address lookup |
| `SHARE_AD_*` | Optional banner/CTA configuration for `/s/{token}` public share pages |

See [CONTRIBUTING.md](CONTRIBUTING.md) for full local development environment details.

---

## Testing & Verification

```bash
# Frontend unit & SSR tests + production build
cd frontend
npm test -- --run
npm run build

# Backend test suite (requires PostgreSQL; see CONTRIBUTING.md)
cd backend
.venv/bin/python -m pytest tests/ -v
```

---

## API, MCP & Integrations

- **Interactive API Docs**: Available at `/docs` (Swagger UI) when the backend is running.
- **API Keys**: Generate scoped keys in **Settings -> API Keys** for external integrations.
- **MCP Server**: Built-in Model Context Protocol endpoint (`/mcp`) for connecting AI assistants such as Claude or ChatGPT.

---

<div align="center">

Built by **[GlyteTech](https://glyte.tech)** · `info@glyte.tech` · `+91 88799839393` · Licensed under [MIT](LICENSE)

</div>
