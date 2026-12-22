---
title: "Enterprise Controls, Multi-Branch, Security & Reconciliation"
description: "Configure Maker-Checker approvals, Bank & UPI auto-reconciliation, TOTP 2FA, SSO, IP allowlists, E-Invoice IRP/GSP, Multi-Branch Stock Transfers, BYO R2 Storage, and DR snapshots."
---

# Enterprise Controls & Management

Open **Settings → Enterprise Controls** (`/settings/enterprise`) to manage advanced governance, security, reconciliation, and multi-branch operations.

![Enterprise Controls, Security & Reconciliation](/screens/enterprise-controls.webp)

## 1. Maker-Checker Approval Workflows
- Enable **Maker-Checker** and set an **Approval Threshold Amount** (e.g., ₹50,000).
- Requests above the threshold appear in the **Approval Queue**, where Managers or Admins can **Approve** or **Reject** with notes.
- Self-approval is blocked automatically: the person who raised a request cannot approve it.

## 2. Bank & UPI Auto-Reconciliation
- Import bank or UPI statement CSVs (`date,reference,description,amount,type`).
- Click **Auto-Reconcile Open Invoices** to match incoming credits against unpaid sales invoices by invoice number or exact due balance, automatically creating active payment receipts and invoice allocations.

## 3. Security: TOTP 2FA, SAML/OIDC SSO & IP Allowlist
- **Personal TOTP 2FA**: Set up any authenticator app (Google Authenticator, Authy, 1Password). When enabled, signing in prompts for your 6-digit code.
- **Tenant IP Allowlist**: Restrict workspace access to specific office/VPN IP addresses or CIDR ranges (e.g., `203.0.113.10, 10.0.0.0/24`).
- **SAML 2.0 / OIDC SSO**: Configure Okta, Google Workspace, or Azure AD issuer URL and client credentials.

## 4. Live E-Invoice (IRP / GSP) & Tally Prime XML
- Connect **ClearTax**, **Masters India**, **NIC Direct**, or use **Sandbox Demo** to mint IRNs and signed QR codes directly from Invoice Preview (**E-Invoice IRN**).
- Export sales vouchers in **Tally Prime XML** format from **Ledgers → Tally XML Export**.

## 5. Multi-Branch Warehouses, Stock Transfers & BYO Infrastructure
- Register multiple branches with state GSTINs under **Settings → Branches & Warehouses** (`/settings/branches`).

![Branches & Warehouses](/screens/branches.webp)

- Transfer inventory between branches under **Stock Transfers** and view real-time **Branch Stock Balances**.
- **BYO Cloud Storage** (`/settings/storage`) & **BYO Database** (`/settings/database`): Connect your own Cloudflare R2 / Backblaze B2 bucket or PostgreSQL database with one-click **Transfer & Clean** migration.
- **DR Snapshots**: Generate SHA-256 verified disaster recovery snapshots to your configured R2/B2 storage.
