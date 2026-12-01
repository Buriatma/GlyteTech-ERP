<div align="center">

<img src="frontend/public/logo.webp" alt="GlyteTech-ERP logo" width="96" height="96">

# GlyteTech-ERP

**Full-Stack GST Billing, Double-Entry Accounting, Inventory, Repair Job Sheets & Automated ERP**

Engineered by **[GlyteTech](https://glyte.tech)** — built for Indian businesses, IT & CCTV integrators, repair centres, traders, and manufacturers.

**[Website](https://glyte.tech)** · **[Support Email](mailto:info@glyte.tech)** · **[WhatsApp / Phone](tel:+9188799839393)** (`+91 88799839393`)

[![Backend: FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi)](https://fastapi.tiangolo.com/)
[![Frontend: React + TypeScript](https://img.shields.io/badge/Frontend-React_TypeScript-3178C6?logo=react)](https://react.dev/)
[![Database: PostgreSQL / Neon](https://img.shields.io/badge/Database-PostgreSQL-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)

</div>

---

## Key Modules & Capabilities

### GST Billing, POS & Compliance
- **Sales & Purchase Invoices** — Drag-and-drop & up/down line reordering, per-line & bill-level discounts, rich-text item descriptions, round-off, cancel/restore/duplicate, and instant invoice table actions (`⋮` menu).
- **Quotations, Delivery Challans & Credit/Debit Notes** — Dedicated number series, 1-click conversion into invoices, and linked stock/ledger reversals.
- **ERPNext-Style Branded PDF Templates** — GlyteTech Green (`glytetech_innovations`), GlyteTech Blue (`glytetech_blue`), Custom Accent, Classic GST, and 58mm/80mm Thermal receipts with parallel multi-copy rendering and LRU caching.
- **GST Returns & E-Way Bill** — GSTR-1 validation & JSON/CSV/PDF export (GSTN Jan 2026 compliant), GSTR-2B / ITC reconciliation, GSTR-3B Worksheet, Tax Ledger (Sales + Purchases), TDS/TCS reports, and E-Way Bill JSON.

### Double-Entry Accounting & Banking
- **Full Financial Statements** — Live Profit & Loss, Trial Balance, Balance Sheet, and Cross-Ledger Day Book.
- **Journal & Contra Vouchers** — Manual double-entry vouchers for cash-to-bank deposits, depreciation, capital, and adjustments.
- **Cash, Bank & Auto-Reconciliation** — Manage Cash & Bank accounts with UPI VPAs, import bank statement CSVs, and auto-match receipts & expenses.
- **Expense & Overhead Tracker** — Categorized business expenses linked to cash/bank accounts.

### Service Desk, AMC & Automation
- **Repair Job Sheets** — Track device intake, PIN/password, accessories, diagnosis, parts/items, technician commissions/payouts, and print customer slips.
- **Automated WhatsApp & Email Payment Reminders** — Scheduled background checks for overdue invoices and expiring **AMC Contracts**, with SMTP/platform email delivery, optional WhatsApp webhook integration, and 1-click `wa.me` links.

### Customers, Suppliers & Inventory
- **Smart Party Registry** — Auto-decode PAN, State & Party Type from GSTIN (plus live GST portal name/address lookup when `GSTINCHECK_API_KEY` is configured), separate **Shipping Addresses**, and **Customer/Vendor Segregations** (`Retail`, `Wholesale`, `Enterprise`, `Dealer`, `VIP`, etc.).
- **Inventory, BOM & Serials** — Real-time stock updates, IMEI/Serial tracking, Manufacturing Bill of Materials (BOM), and **Unified CSV Import & Export** for Customers, Suppliers, and Items from a single template.
- **GlyteTech Public Share Links & Branded Emails** — Mobile-first `/s/{token}` pages with live UPI QR payment and PDF download, plus one-click Email Invoice and Email Ledger Statement.

### Enterprise Administration & Mobile PWA
- **Multi-Company & RBAC** — Run multiple companies with granular `Admin`, `Manager`, `Staff`, and `Viewer` permissions (`/settings/users`).
- **Mobile PWA Shell** — Installable web app (`manifest.webmanifest`), adaptive scrolling sidebar, bottom tab bar, and instant mobile HTML invoice preview.
- **Database Backups & AI Integrations** — 1-click PostgreSQL/Neon backups, REST API (`/docs`), and built-in MCP server.

---

## Setup & Deployment Guides

Choose the deployment mode that fits your environment:
- [Option 1: Docker (Recommended for VPS & Production)](#option-1-docker-setup)
- [Option 2: Bare-Metal (Linux / macOS / VPS)](#option-2-bare-metal-setup)
- [Option 3: 100% Offline / Local LAN Mode (No Internet Required)](#option-3-100-offline--local-lan-setup)

---

### Option 1: Docker Setup

1. **Clone the repository & configure environment files**
   ```bash
   git clone https://github.com/Buriatma/GlyteTech-ERP.git
   cd GlyteTech-ERP
   cp .env.example .env
   cp backend/.env.example backend/.env.production
   ```
   Update `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` in `.env`, and set a strong `SECRET_KEY` in `backend/.env.production`.

2. **Start in Production mode** (PostgreSQL + FastAPI + Nginx Frontend on port `80`)
   ```bash
   docker compose --profile prod up -d --build
   ```
   - App UI: `http://localhost` (or `http://<your-server-ip>`)
   - Backend API: `http://localhost:8000`

3. **Or start in Development mode** (hot-reload on port `5173` & `8000`)
   ```bash
   cp backend/.env.example backend/.env.development
   docker compose --profile dev up -d --build
   ```

---

### Option 2: Bare-Metal Setup

#### Prerequisites
- **Python 3.11+**, **Node.js 20+**, **PostgreSQL 15+** (or Neon DB)
- **WeasyPrint** system libraries (or **Chromium / Google Chrome** for PDF fallback)

#### 1. Backend Setup
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Configure environment (set DATABASE_URL and SECRET_KEY)
cp .env.example .env.development

# Start FastAPI (auto-applies database migrations on boot)
uvicorn app_main:app --host 0.0.0.0 --port 8000
```
- For production, run behind `systemd` / `gunicorn -k uvicorn.workers.UvicornWorker` and Nginx.

#### 2. Frontend Setup
```bash
cd frontend
npm ci

# Development server
npm run dev -- --host 0.0.0.0 --port 5173

# OR Production build (serve `frontend/dist` with Nginx)
npm run build
```

#### 3. Run Tests
```bash
# Frontend tests & build
cd frontend && npm test -- --run && npm run build

# Backend tests (requires PostgreSQL)
cd backend && .venv/bin/python -m pytest tests/ -v
```

---

### Option 3: 100% Offline / Local LAN Setup

GlyteTech-ERP can run **completely offline** on a single shop PC, Mac, or local office server with zero internet dependency:

1. **Use Local PostgreSQL (instead of cloud Neon DB)**
   ```bash
   # Example on Ubuntu/Debian or macOS Homebrew PostgreSQL
   createdb glytetech_erp
   ```
   Set `DATABASE_URL` in `backend/.env.production` (or `.env.development`) to your local Postgres:
   ```env
   DATABASE_URL=postgresql://postgres:yourpassword@localhost:5432/glytetech_erp
   SECRET_KEY=replace-with-a-long-random-secret
   DEPLOYMENT_MODE=single_tenant
   AUTO_BACKUP_EMAIL_ENABLED=false
   ```

2. **Leave Cloud/External Integrations Blank**
   - Do **not** set `GSTINCHECK_API_KEY`, `OAUTH_GOOGLE_*`, `PLATFORM_SMTP_*`, or analytics keys—GSTIN checksum/PAN/state decoding, UPI QR code generation, PDF rendering, accounting, job sheets, and backups all work locally without internet.

3. **Offline PDF Generation**
   - Either install WeasyPrint's native libraries (recommended on Linux: `libpango-1.0-0 libpangocairo-1.0-0 libgdk-pixbuf2.0-0 libffi-dev`) **or** have Google Chrome / Chromium installed locally—all logos and UPI QR codes are embedded as `data:` URIs.

4. **Share Across Shop Wi-Fi / LAN**
   - Start backend with `--host 0.0.0.0 --port 8000` and frontend with `--host 0.0.0.0 --port 5173` (or Docker/Nginx on port `80`).
   - Open `http://<server-lan-ip>:5173` (or `http://<server-lan-ip>`) on any billing counter, laptop, tablet, or phone on the same Wi-Fi, and tap **Add to Home Screen** to use it like a native app.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Backend** | FastAPI, SQLAlchemy, Pydantic, Uvicorn, HTTPX |
| **Frontend** | React 18, TypeScript, Vite, TanStack Query, Zustand, Framer Motion, Lucide |
| **Database** | PostgreSQL (Neon DB) with Row-Level Security & SQL migrations |
| **PDF Engine** | WeasyPrint / Headless Chromium with parallel rendering & LRU cache |

---

<div align="center">

Built with precision by **[GlyteTech](https://glyte.tech)** · `info@glyte.tech` · `+91 88799839393`

</div>
