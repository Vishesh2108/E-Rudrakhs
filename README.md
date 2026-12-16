# E-Society Management App

A zero-subscription, senior-friendly residential housing society maintenance, billing, and financial management web application built for **Rudraksh Society** (2 blocks, 112 flats).

Designed for non-technical committee members and treasurers, with instant **English | ગુજરાતી** language switching, mobile-first screens, automated advance & late-fee tracking, and print-ready A4/A5 PDFs.

---

## Key Features

- **Role-Based Access Control (JWT Auth):** Supports `SUPER_ADMIN`, `COMMITTEE_MEMBER`, `ACCOUNTANT`, and `RESIDENT` roles with audit-logged actions.
- **Flats & 360° Member Ledger:**
  - Searchable 112-flat directory with inline resident, phone, and occupancy management (`Self-Occupied` vs. `Rented`).
  - Color-coded 12-month (Apr–Mar) maintenance status grid (`PAID`, `ADVANCE PAID`, `PARTIAL`, `UNPAID`, `UPCOMING`).
  - At-a-glance advance summary (`Paid Through`, `Current Month`, `Upcoming Months`) and combined **Maintenance Bills & Advance Schedule**.
- **FIFO Billing, Advance Lifecycle & Late Fee Controls:**
  - One-click **Quick Collect** modal with 1-tap amount chips (`₹500`, `₹800`, `Full Due`) and `Save & Collect Next Flat`.
  - Automatic FIFO allocation across oldest unpaid bills; excess payment goes to Advance Credit and automatically transitions from **`Advance`** to **`Paid`** as each billing month arrives or bills are generated.
  - Configurable late fee amount, due day, grace period, frequency (`Once per Bill`, `Once per Payment`, `Monthly Recurring`), and committee late-fee waivers/adjustments with reason tracking.
  - Monthly bill generator with month selector, live billed/pending flat counter, and automatic advance credit adjustment.
- **Modern Print-Ready PDFs & In-App Receipt Viewer:**
  - **Maintenance Receipts (A4 Portrait / A5 Landscape):** Itemized breakdown (Maintenance, Late Fee, Advance Paid vs. Paid months), custom theme color, optional Society Logo, Authorized Signature, and Society Stamp (or automatic digital verification notice), plus live preview in Settings.
  - **Annual Passbook Statement (FY Apr–Mar):** Per-flat yearly ledger PDF including advance-covered months and FY summary.
  - **Defaulters Notice PDF & WhatsApp Reminders:** Multi-page pending dues notice with UPI details, overdue breakdown, and 1-click WhatsApp reminders with `Last Reminded` tracking.
  - **Expense Payment Vouchers:** A5 landscape expense vouchers with uploaded bill/invoice photo viewer.
- **Senior-Friendly Expenses, Extra Income & Cash ↔ Bank Ledger:**
  - Live **Cash in Hand**, **Bank Balance**, **Total Spent**, and **Extra Income** cards.
  - 1-tap category chips, big Cash/UPI/Cheque mode cards, Before → After balance previews for Cash ↔ Bank deposits/withdrawals, and full transfer history.
- **Settings, Excel Importer & Year-End CA Export:**
  - Interactive 3-step Excel/CSV importer, Financial Year rollover, human-readable audit log, and multi-sheet Year-End CA Excel export.

---

## Tech Stack

- **Backend:** Python, FastAPI, SQLAlchemy, PostgreSQL, ReportLab, Pandas, OpenPyXL, Uvicorn
- **Frontend:** React 19, Vite 8, Tailwind CSS v4, Axios, Lucide Icons

---

## Project Structure : 

```text
E-Socetiy/
├── backend/
│   ├── auth.py            # JWT authentication, RBAC role guards, audit logging
│   ├── database.py        # SQLAlchemy engine & session setup
│   ├── main.py            # FastAPI routes, billing/FIFO logic, schema migrations
│   ├── models.py          # Database models (Flats, Residents, Bills, Payments, etc.)
│   ├── pdf_generator.py   # ReportLab PDF generators (Receipts, Statements, Notices, Vouchers)
│   └── seed.py            # Initial society & flats seeder
├── frontend/
│   ├── src/
│   │   ├── api.js         # Axios client, auth interceptor, authenticated file downloads
│   │   ├── components/    # QuickCollectModal, ModernReceipt, ReceiptViewerModal, PaymentStatusBadge
│   │   ├── context/       # LanguageContext (English / Gujarati)
│   │   └── pages/         # Login, Dashboard, Flats, BillingPayments, ExpensesCashBank, ReportsSettings
│   └── package.json
├── pyproject.toml
└── .gitignore
```

---

## Local Setup

### 1. Prerequisites
- Python `>= 3.15` (with [`uv`](https://docs.astral.sh/uv/))
- Node.js `>= 18` & npm
- PostgreSQL database

### 2. Configure Environment Variables

Create a `.env` file in the project root (`C:\E-Socetiy\.env`):

```env
DATABASE_URL=postgresql+psycopg2://postgres:your_password@localhost:5432/society_db
SECRET_KEY=replace_with_a_long_random_secret_key
CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173
```

Optional frontend env (`frontend/.env` for cloud deployments):

```env
VITE_API_URL=http://127.0.0.1:8000
```

### 3. Run the Backend

```powershell
# Install Python dependencies
uv sync

# (Optional, first-time setup) Seed initial society, admin user, and 112 flats
uv run python -m backend.seed

# Start FastAPI server
uv run uvicorn backend.main:app --reload
```

Backend API & Swagger docs will be available at `http://127.0.0.1:8000/docs`.

### 4. Run the Frontend

```powershell
cd frontend
npm install
npm run dev
```

Frontend will be available at `http://localhost:5173`.

---

## Production Build

```powershell
npm --prefix frontend run build
```
````
