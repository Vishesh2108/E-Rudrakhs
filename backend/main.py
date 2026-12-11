import os
import io
import json
import logging
import math
import re
import urllib.parse
from datetime import date, datetime
from typing import Optional, List

import pandas as pd
from fastapi import FastAPI, Depends, HTTPException, status, UploadFile, File, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session
from sqlalchemy import func, inspect, text

from backend.database import SessionLocal, engine, Base
from backend.models import (
    User,
    SystemSetting,
    Flat,
    Resident,
    MaintenanceBill,
    Payment,
    Expense,
    CashBankTransfer,
    AuditLog,
    Category,
    OtherIncome
)
from backend.auth import (
    get_db,
    get_current_user,
    RoleChecker,
    verify_password,
    get_password_hash,
    create_access_token,
    log_audit
)
from backend.pdf_generator import generate_receipt_pdf, generate_defaulters_pdf

logger = logging.getLogger(__name__)

Base.metadata.create_all(bind=engine)

def ensure_maintenance_bill_payment_columns():
    if engine is None:
        return

    column_names = {
        column["name"]
        for column in inspect(engine).get_columns("maintenance_bills")
    }
    with engine.begin() as connection:
        if "paid_date" not in column_names:
            connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN paid_date DATE"))
        if "receipt_number" not in column_names:
            connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN receipt_number VARCHAR(100)"))

ensure_maintenance_bill_payment_columns()

# Auto-seed default Category rows if empty
def seed_default_categories():
    db = SessionLocal()
    try:
        count = db.query(Category).count()
        if count == 0:
            default_categories = [
                # Expenses
                Category(name="Lift AMC", type="EXPENSE"),
                Category(name="Water Tanker", type="EXPENSE"),
                Category(name="Electricity Bill", type="EXPENSE"),
                Category(name="Cleaning & Housekeeping", type="EXPENSE"),
                Category(name="Security Salary", type="EXPENSE"),
                Category(name="Plumbing & Repair", type="EXPENSE"),
                # Income
                Category(name="Scrap / Old Material Sale", type="INCOME"),
                Category(name="Hall / Terrace Booking", type="INCOME"),
                Category(name="Donation / Festival Fund", type="INCOME"),
                Category(name="Late Fee / Penalty", type="INCOME"),
            ]
            db.add_all(default_categories)
            db.commit()
    except Exception as e:
        db.rollback()
    finally:
        db.close()

seed_default_categories()

app = FastAPI(title="E-Society Backend API")

def build_receipt_url(receipt_number: str) -> str:
    safe_receipt_number = receipt_number.replace("/", "_").replace("\\", "_")
    return f"http://127.0.0.1:8000/storage/receipts/{safe_receipt_number}.pdf"

IMPORT_TEMPLATE_COLUMNS = [
    "Flat_Number",
    "Resident_Name",
    "Phone",
    "Occupancy",
    "Paid_Months",
    "Unpaid_Months",
    "Advance_Balance",
]


def _read_import_dataframe(upload_file: UploadFile, nrows: Optional[int] = None):
    extension = os.path.splitext(upload_file.filename or "")[1].lower()
    if extension not in {".xlsx", ".csv"}:
        raise HTTPException(status_code=400, detail="Upload an .xlsx or .csv file.")

    try:
        if extension == ".xlsx":
            dataframe = pd.read_excel(upload_file.file, sheet_name=0, engine="openpyxl", nrows=nrows)
        else:
            dataframe = pd.read_csv(upload_file.file, nrows=nrows)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not read the uploaded spreadsheet: {exc}") from exc

    dataframe.columns = [str(column).strip() for column in dataframe.columns]
    return dataframe


def _import_value_is_missing(value) -> bool:
    if value is None:
        return True
    try:
        return bool(pd.isna(value))
    except (TypeError, ValueError):
        return False


def _serialize_import_value(value):
    if _import_value_is_missing(value):
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if hasattr(value, "item"):
        value = value.item()
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def _header_key(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(value).strip().lower()).strip("_")


def _suggest_import_mapping(columns: list) -> dict:
    normalized_columns = {_header_key(column): column for column in columns}

    def find_column(*aliases):
        for alias in aliases:
            if alias in normalized_columns:
                return normalized_columns[alias]
        return None

    month_columns = {}
    for column in columns:
        try:
            month_columns[column] = _parse_import_month(column).strftime("%Y-%m")
        except ValueError:
            continue

    return {
        "flat_col": find_column("flat_number", "flat_no", "flat", "flatnum"),
        "name_col": find_column("resident_name", "name", "owner_name", "tenant_name"),
        "phone_col": find_column("phone", "phone_number", "mobile", "mobile_number", "whatsapp"),
        "occupancy_col": find_column("occupancy", "occupancy_status", "status"),
        "advance_col": find_column("advance_balance", "advance_credit", "advance_credit_balance"),
        "pending_due_col": find_column("pending_due", "pending_dues", "pending_due_amount", "dues"),
        "month_columns": month_columns,
        "paid_months_col": find_column("paid_months"),
        "unpaid_months_col": find_column("unpaid_months"),
    }


def _normalize_import_flat_number(value) -> Optional[str]:
    if _import_value_is_missing(value):
        return None
    flat_value = str(value).strip().upper()
    flat_value = re.sub(r"^FLAT\s*", "", flat_value)
    flat_value = re.sub(r"[\s/]+", "-", flat_value).strip("-")
    match = re.fullmatch(r"([AB12])-?(\d{1,4})", flat_value)
    if not match:
        return None

    prefix, number = match.groups()
    block = {"A": "1", "B": "2"}.get(prefix, prefix)
    return f"{block}-{number.zfill(3)}"


def _normalize_import_occupancy(value) -> str:
    text_value = "" if _import_value_is_missing(value) else str(value).strip().lower()
    if any(term in text_value for term in ("rent", "tenant", "bhaduat")):
        return "RENTED"
    return "SELF_OCCUPIED"


def _parse_import_month(value) -> date:
    if isinstance(value, datetime):
        return date(value.year, value.month, 1)
    if isinstance(value, date):
        return date(value.year, value.month, 1)

    text_value = str(value).strip()
    formats = ("%Y-%m", "%Y/%m", "%m/%Y", "%m-%Y", "%b %Y", "%B %Y", "%b-%Y", "%B-%Y")
    for date_format in formats:
        try:
            parsed = datetime.strptime(text_value, date_format)
            return date(parsed.year, parsed.month, 1)
        except ValueError:
            continue
    raise ValueError(f"Invalid month '{text_value}'. Use YYYY-MM or a month name with year.")


def _parse_import_amount(value, field_name: str, row_number: int) -> Optional[float]:
    if _import_value_is_missing(value) or (isinstance(value, str) and not value.strip()):
        return None
    text_value = str(value).replace(",", "").replace("₹", "").replace("Rs.", "").strip()
    try:
        amount = float(text_value)
    except (TypeError, ValueError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Row {row_number}: {field_name} must be a non-negative number."
        ) from exc
    if not math.isfinite(amount) or amount < 0:
        raise HTTPException(status_code=400, detail=f"Row {row_number}: {field_name} must be a non-negative number.")
    return amount


def _classify_import_month(value):
    if _import_value_is_missing(value):
        return "UNPAID", None
    if isinstance(value, bool):
        return ("PAID", None) if value else ("UNPAID", None)

    text_value = str(value).strip().lower()
    if text_value in {"", "0", "pending", "unpaid", "no", "n"}:
        return "UNPAID", None
    if text_value in {"paid", "yes", "y", "p", "done"}:
        return "PAID", None

    try:
        numeric_value = float(value)
    except (TypeError, ValueError):
        return None, None
    if not math.isfinite(numeric_value):
        return None, None
    if numeric_value < 0:
        return "INVALID", numeric_value
    if numeric_value > 0:
        return "PAID", numeric_value
    return "UNPAID", None


def _parse_import_month_list(value, row_number: int, column_name: str) -> list:
    if _import_value_is_missing(value) or not str(value).strip():
        return []
    months = []
    for month_text in re.split(r"[,;]", str(value)):
        if not month_text.strip():
            continue
        try:
            months.append(_parse_import_month(month_text))
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Row {row_number}, column {column_name}: {exc}"
            ) from exc
    return months

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Ensure storage directories exist and mount static files
STORAGE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "storage"))
os.makedirs(os.path.join(STORAGE_DIR, "receipts"), exist_ok=True)
os.makedirs(os.path.join(STORAGE_DIR, "expenses"), exist_ok=True)
os.makedirs(os.path.join(STORAGE_DIR, "reports"), exist_ok=True)
app.mount("/storage", StaticFiles(directory=STORAGE_DIR), name="storage")

# Roles definition
ADMIN_ROLE = RoleChecker(["SUPER_ADMIN"])
COMMITTEE_ROLES = RoleChecker(["SUPER_ADMIN", "COMMITTEE_MEMBER"])
ACCOUNTANT_ROLES = RoleChecker(["SUPER_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT"])
ALL_ROLES = RoleChecker(["SUPER_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT", "RESIDENT"])

# Pydantic Schemas
class LoginRequest(BaseModel):
    username: str
    password: str

class FlatUpdateRequest(BaseModel):
    occupancy_status: str  # SELF_OCCUPIED, RENTED, VACANT
    owner_name: Optional[str] = None
    owner_whatsapp: Optional[str] = None
    owner_email: Optional[str] = None
    tenant_name: Optional[str] = None
    tenant_whatsapp: Optional[str] = None
    tenant_email: Optional[str] = None
    receive_whatsapp_bills: Optional[str] = "OWNER"  # OWNER, TENANT, BOTH

class PaymentCreateRequest(BaseModel):
    flat_id: int
    amount_received: float
    payment_mode: str  # CASH, UPI, CHEQUE
    payment_date: Optional[date] = None
    allow_advance: bool = False
    cheque_number: Optional[str] = None
    bank_name: Optional[str] = None
    transaction_ref: Optional[str] = None
    upi_reference: Optional[str] = None
    months_covered: Optional[str] = None
    is_full_year_advance: Optional[bool] = False

class ChequeStatusUpdateRequest(BaseModel):
    cheque_status: str  # CLEARED, BOUNCED

class VoidPaymentRequest(BaseModel):
    void_reason: str

class TransferCreateRequest(BaseModel):
    transfer_date: date
    transfer_type: str  # CASH_TO_BANK, BANK_TO_CASH
    amount: float
    notes: Optional[str] = None

class SettingUpdateRequest(BaseModel):
    society_name: Optional[str] = None
    society_address: Optional[str] = None
    registration_no: Optional[str] = None
    receipt_theme_color: Optional[str] = None
    receipt_footer_note: Optional[str] = None
    self_occupied_rate: Optional[float] = None
    rented_rate: Optional[float] = None
    late_fee_amount: Optional[float] = None
    due_day_of_month: Optional[int] = None
    receipt_prefix: Optional[str] = None
    next_receipt_serial_no: Optional[int] = None

class UserCreateRequest(BaseModel):
    username: str
    password: str
    role: str  # SUPER_ADMIN, COMMITTEE_MEMBER, ACCOUNTANT
    flat_id: Optional[int] = None

class CategoryCreateRequest(BaseModel):
    name: str
    type: str  # 'EXPENSE' or 'INCOME'

class OtherIncomeCreateRequest(BaseModel):
    income_date: Optional[date] = None
    category: str
    received_from: str
    description: Optional[str] = None
    amount: float
    payment_mode: str  # 'CASH', 'UPI', 'CHEQUE'


# -----------------------------------------------------------------------------
# Auth Endpoint
# -----------------------------------------------------------------------------
@app.post("/api/auth/login")
def login(req: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == req.username).first()
    if not user or not verify_password(req.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password"
        )
    if not user.is_active:
        raise HTTPException(status_code=400, detail="Inactive user account")

    token = create_access_token(data={"sub": user.username, "role": user.role, "id": user.id})
    return {
        "access_token": token,
        "token_type": "bearer",
        "username": user.username,
        "role": user.role,
        "flat_id": user.flat_id
    }

# -----------------------------------------------------------------------------
# Dashboard Endpoint
# -----------------------------------------------------------------------------
@app.get("/api/dashboard")
def get_dashboard(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    today = date.today()

    # Total collection this month
    start_of_month = date(today.year, today.month, 1)
    month_payments = db.query(func.sum(Payment.amount_received)).filter(
        Payment.payment_date >= start_of_month,
        Payment.is_void == False,
        Payment.cheque_status != "BOUNCED"
    ).scalar() or 0.0

    # Total pending dues
    bills = db.query(MaintenanceBill).all()
    total_pending_dues = sum(max(0.0, bill.total_payable - bill.amount_paid) for bill in bills)

    # Defaulters count (flats with unpaid/partial balance > 0)
    defaulters_count = db.query(MaintenanceBill.flat_id).filter(
        MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"]),
        (MaintenanceBill.total_payable - MaintenanceBill.amount_paid) > 0
    ).distinct().count()

    # Live Cash and Bank Balances
    # Cash Received (+)
    cash_in = db.query(func.sum(Payment.amount_received)).filter(
        Payment.payment_mode == "CASH",
        Payment.is_void == False
    ).scalar() or 0.0

    cash_other_income = db.query(func.sum(OtherIncome.amount)).filter(
        OtherIncome.payment_mode == "CASH"
    ).scalar() or 0.0

    # Cash Transfers (+) / (-)
    cash_transfers_in = db.query(func.sum(CashBankTransfer.amount)).filter(
        CashBankTransfer.transfer_type.in_(["BANK_TO_CASH", "OPENING_BALANCE"]),
        CashBankTransfer.notes.ilike("%cash%")
    ).scalar() or 0.0

    cash_transfers_out = db.query(func.sum(CashBankTransfer.amount)).filter(
        CashBankTransfer.transfer_type == "CASH_TO_BANK"
    ).scalar() or 0.0

    # Cash Expenses (-)
    cash_expenses = db.query(func.sum(Expense.amount)).filter(
        Expense.payment_mode == "CASH"
    ).scalar() or 0.0

    live_cash_in_hand = cash_in + cash_other_income + cash_transfers_in - cash_transfers_out - cash_expenses

    # Bank Received (+)
    bank_in = db.query(func.sum(Payment.amount_received)).filter(
        Payment.payment_mode.in_(["UPI", "CHEQUE"]),
        Payment.is_void == False,
        Payment.cheque_status != "BOUNCED"
    ).scalar() or 0.0

    bank_other_income = db.query(func.sum(OtherIncome.amount)).filter(
        OtherIncome.payment_mode.in_(["UPI", "CHEQUE"])
    ).scalar() or 0.0

    bank_transfers_in = db.query(func.sum(CashBankTransfer.amount)).filter(
        CashBankTransfer.transfer_type.in_(["CASH_TO_BANK", "OPENING_BALANCE"]),
        CashBankTransfer.notes.ilike("%bank%")
    ).scalar() or 0.0

    bank_transfers_out = db.query(func.sum(CashBankTransfer.amount)).filter(
        CashBankTransfer.transfer_type == "BANK_TO_CASH"
    ).scalar() or 0.0

    bank_expenses = db.query(func.sum(Expense.amount)).filter(
        Expense.payment_mode.in_(["UPI", "CHEQUE"])
    ).scalar() or 0.0

    live_bank_balance = bank_in + bank_other_income + bank_transfers_in - bank_transfers_out - bank_expenses

    # Total Expenses
    total_expenses = db.query(func.sum(Expense.amount)).scalar() or 0.0

    return {
        "total_collection_this_month": float(month_payments),
        "total_pending_dues": float(total_pending_dues),
        "defaulters_count": int(defaulters_count),
        "live_cash_in_hand": float(live_cash_in_hand),
        "live_bank_balance": float(live_bank_balance),
        "total_expenses": float(total_expenses)
    }

# -----------------------------------------------------------------------------
# Flats Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/flats")
def get_flats(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    flats = db.query(Flat).all()
    result = []
    for f in flats:
        residents = db.query(Resident).filter(Resident.flat_id == f.id, Resident.is_active == True).all()
        owner = next((r for r in residents if r.role == "OWNER"), None)
        tenant = next((r for r in residents if r.role == "TENANT"), None)

        bills = db.query(MaintenanceBill).filter(MaintenanceBill.flat_id == f.id).all()
        pending_dues = sum(max(0.0, b.total_payable - b.amount_paid) for b in bills)

        result.append({
            "id": f.id,
            "block": f.block,
            "flat_number": f.flat_number,
            "flat_type": f.flat_type,
            "occupancy_status": f.occupancy_status,
            "advance_credit_balance": f.advance_credit_balance,
            "pending_dues": pending_dues,
            "owner": {
                "id": owner.id,
                "name": owner.full_name,
                "whatsapp": owner.whatsapp_number,
                "email": owner.email,
                "receive_whatsapp_bills": owner.receive_whatsapp_bills
            } if owner else None,
            "tenant": {
                "id": tenant.id,
                "name": tenant.full_name,
                "whatsapp": tenant.whatsapp_number,
                "email": tenant.email,
                "receive_whatsapp_bills": tenant.receive_whatsapp_bills
            } if tenant else None
        })
    return result

@app.put("/api/flats/{flat_id}")
def update_flat(
    flat_id: int,
    req: FlatUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    flat = db.query(Flat).filter(Flat.id == flat_id).first()
    if not flat:
        raise HTTPException(status_code=404, detail="Flat not found")

    old_values = {
        "occupancy_status": flat.occupancy_status,
    }

    flat.occupancy_status = req.occupancy_status

    # Owner update/creation
    if req.owner_name:
        owner = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.role == "OWNER").first()
        recv_wa_owner = req.receive_whatsapp_bills in ["OWNER", "BOTH"]
        if owner:
            owner.full_name = req.owner_name
            owner.whatsapp_number = req.owner_whatsapp
            owner.email = req.owner_email
            owner.receive_whatsapp_bills = recv_wa_owner
            owner.is_active = True
        else:
            owner = Resident(
                flat_id=flat.id,
                full_name=req.owner_name,
                role="OWNER",
                whatsapp_number=req.owner_whatsapp,
                email=req.owner_email,
                receive_whatsapp_bills=recv_wa_owner,
                is_active=True
            )
            db.add(owner)

    # Tenant update/creation
    if req.tenant_name and req.occupancy_status == "RENTED":
        tenant = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.role == "TENANT").first()
        recv_wa_tenant = req.receive_whatsapp_bills in ["TENANT", "BOTH"]
        if tenant:
            tenant.full_name = req.tenant_name
            tenant.whatsapp_number = req.tenant_whatsapp
            tenant.email = req.tenant_email
            tenant.receive_whatsapp_bills = recv_wa_tenant
            tenant.is_active = True
        else:
            tenant = Resident(
                flat_id=flat.id,
                full_name=req.tenant_name,
                role="TENANT",
                whatsapp_number=req.tenant_whatsapp,
                email=req.tenant_email,
                receive_whatsapp_bills=recv_wa_tenant,
                is_active=True
            )
            db.add(tenant)
    elif req.occupancy_status != "RENTED":
        # Deactivate tenant if status changed to SELF_OCCUPIED or VACANT
        tenants = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.role == "TENANT").all()
        for t in tenants:
            t.is_active = False

    new_values = {
        "occupancy_status": flat.occupancy_status,
        "owner_name": req.owner_name,
        "tenant_name": req.tenant_name
    }

    db.commit()
    log_audit(db, "flats", flat.id, "UPDATE", old_values, new_values, current_user.username)
    return {"message": "Flat updated successfully"}

# -----------------------------------------------------------------------------
# Spreadsheet Import Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/import/template")
def download_import_template(
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        pd.DataFrame(columns=IMPORT_TEMPLATE_COLUMNS).to_excel(writer, index=False, sheet_name="Flats")
    output.seek(0)
    return StreamingResponse(
        output,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="E_Society_Import_Template.xlsx"'}
    )


@app.post("/api/import/preview")
def preview_spreadsheet_import(
    file: UploadFile = File(...),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    dataframe = _read_import_dataframe(file, nrows=5)
    columns = list(dataframe.columns)
    preview_rows = [
        {
            column: _serialize_import_value(row[column])
            for column in columns
        }
        for _, row in dataframe.iterrows()
    ]
    return {
        "columns": columns,
        "preview_rows": preview_rows,
        "suggested_mapping": _suggest_import_mapping(columns)
    }


@app.post("/api/import/excel")
def import_spreadsheet(
    file: UploadFile = File(...),
    mapping: str = Form(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    try:
        mapping_data = json.loads(mapping)
    except (TypeError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="Mapping must be valid JSON.") from exc
    if not isinstance(mapping_data, dict):
        raise HTTPException(status_code=400, detail="Mapping must be a JSON object.")

    dataframe = _read_import_dataframe(file)
    columns = set(dataframe.columns)
    flat_column = mapping_data.get("flat_col")
    month_mapping = mapping_data.get("month_columns") or {}
    if not isinstance(month_mapping, dict):
        raise HTTPException(status_code=400, detail="month_columns must be a JSON object.")
    if not flat_column or flat_column not in columns:
        raise HTTPException(status_code=400, detail="Select a valid flat number column.")

    optional_columns = (
        "name_col",
        "phone_col",
        "occupancy_col",
        "advance_col",
        "pending_due_col",
        "paid_months_col",
        "unpaid_months_col",
    )
    selected_columns = [flat_column]
    selected_columns.extend(
        mapping_data.get(key)
        for key in optional_columns
        if mapping_data.get(key)
    )
    selected_columns.extend(str(column) for column in month_mapping)
    missing_columns = [column for column in selected_columns if column not in columns]
    if missing_columns:
        raise HTTPException(
            status_code=400,
            detail=f"Mapped column(s) not found in the upload: {', '.join(missing_columns)}."
        )

    parsed_month_mapping = {}
    mapped_month_dates = set()
    for column, month_value in month_mapping.items():
        try:
            month_date = _parse_import_month(month_value)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        if month_date in mapped_month_dates:
            raise HTTPException(status_code=400, detail=f"More than one column is mapped to {month_date:%Y-%m}.")
        mapped_month_dates.add(month_date)
        parsed_month_mapping[str(column)] = month_date

    has_month_mapping = bool(
        parsed_month_mapping
        or mapping_data.get("paid_months_col")
        or mapping_data.get("unpaid_months_col")
    )
    imported_flat_ids = set()
    paid_bills_created = 0
    unpaid_bills_created = 0
    skipped_rows = 0
    generated_receipts = []
    generated_pdf_paths = []
    uploaded_name = os.path.basename(file.filename or "spreadsheet")

    try:
        setting = db.query(SystemSetting).first()
        if not setting:
            setting = SystemSetting()
            db.add(setting)
            db.flush()

        for row_number, (_, row) in enumerate(dataframe.iterrows(), start=2):
            flat_number = _normalize_import_flat_number(row.get(flat_column))
            if not flat_number:
                skipped_rows += 1
                continue

            occupancy = _normalize_import_occupancy(
                row.get(mapping_data["occupancy_col"])
                if mapping_data.get("occupancy_col")
                else None
            )
            flat = db.query(Flat).filter(Flat.flat_number == flat_number).first()
            if not flat:
                flat = Flat(
                    block=f"Block {flat_number.split('-', 1)[0]}",
                    flat_number=flat_number,
                    occupancy_status=occupancy,
                )
                db.add(flat)
                db.flush()
            else:
                flat.occupancy_status = occupancy

            resident_name = ""
            if mapping_data.get("name_col"):
                name_value = row.get(mapping_data["name_col"])
                resident_name = "" if _import_value_is_missing(name_value) else str(name_value).strip()

            resident_phone = ""
            if mapping_data.get("phone_col"):
                phone_value = row.get(mapping_data["phone_col"])
                if not _import_value_is_missing(phone_value):
                    if isinstance(phone_value, float) and phone_value.is_integer():
                        resident_phone = str(int(phone_value))
                    else:
                        resident_phone = str(phone_value).strip()

            resident_role = "TENANT" if occupancy == "RENTED" else "OWNER"
            resident = db.query(Resident).filter(
                Resident.flat_id == flat.id,
                Resident.role == resident_role
            ).first()
            if resident_name:
                if not resident:
                    resident = Resident(
                        flat_id=flat.id,
                        full_name=resident_name,
                        role=resident_role,
                    )
                    db.add(resident)
                resident.full_name = resident_name
                resident.is_active = True
                resident.receive_whatsapp_bills = True
            if resident and resident_phone:
                resident.whatsapp_number = resident_phone

            if mapping_data.get("advance_col"):
                advance_balance = _parse_import_amount(
                    row.get(mapping_data["advance_col"]),
                    "Advance balance",
                    row_number,
                )
                if advance_balance is not None:
                    flat.advance_credit_balance = advance_balance

            month_states = {}

            def add_month_state(month_date, status_value, paid_amount=None):
                current = month_states.get(month_date)
                if current is None or status_value == "PAID":
                    month_states[month_date] = (status_value, paid_amount)

            for column, month_date in parsed_month_mapping.items():
                month_status, numeric_amount = _classify_import_month(row.get(column))
                if month_status == "INVALID":
                    raise HTTPException(
                        status_code=400,
                        detail=f"Row {row_number}, column {column}: payment amount cannot be negative."
                    )
                if month_status:
                    add_month_state(month_date, month_status, numeric_amount)

            for key, month_status in (
                ("paid_months_col", "PAID"),
                ("unpaid_months_col", "UNPAID"),
            ):
                month_list_column = mapping_data.get(key)
                if not month_list_column:
                    continue
                for month_date in _parse_import_month_list(
                    row.get(month_list_column),
                    row_number,
                    month_list_column,
                ):
                    add_month_state(month_date, month_status)

            monthly_rate = (
                float(setting.rented_rate or 800.0)
                if occupancy == "RENTED"
                else float(setting.self_occupied_rate or 500.0)
            )
            due_day = min(max(int(setting.due_day_of_month or 10), 1), 28)
            resident_for_receipt = resident_name or (
                resident.full_name if resident else "N/A"
            )

            for month_date, (month_status, numeric_amount) in sorted(month_states.items()):
                existing_bill = db.query(MaintenanceBill).filter(
                    MaintenanceBill.flat_id == flat.id,
                    MaintenanceBill.bill_month == month_date,
                ).first()
                if existing_bill:
                    continue

                bill_amount = numeric_amount if numeric_amount is not None else monthly_rate
                is_paid = month_status == "PAID"
                bill = MaintenanceBill(
                    flat_id=flat.id,
                    bill_month=month_date,
                    base_amount=bill_amount,
                    arrears_amount=0.0,
                    late_fee=0.0,
                    total_payable=bill_amount,
                    amount_paid=bill_amount if is_paid else 0.0,
                    due_date=date(month_date.year, month_date.month, due_day),
                    status="PAID" if is_paid else "UNPAID",
                    paid_date=month_date if is_paid else None,
                )
                db.add(bill)
                db.flush()

                if is_paid:
                    next_serial = int(setting.last_receipt_number or 0) + 1
                    receipt_prefix = setting.receipt_prefix or "SOC/2026-27/"
                    receipt_number = f"{receipt_prefix}{next_serial:04d}"
                    safe_receipt_number = receipt_number.replace("/", "_").replace("\\", "_")
                    expected_pdf_path = os.path.join(STORAGE_DIR, "receipts", f"{safe_receipt_number}.pdf")
                    while (
                        db.query(Payment).filter(Payment.receipt_number == receipt_number).first()
                        or os.path.exists(expected_pdf_path)
                    ):
                        next_serial += 1
                        receipt_number = f"{receipt_prefix}{next_serial:04d}"
                        safe_receipt_number = receipt_number.replace("/", "_").replace("\\", "_")
                        expected_pdf_path = os.path.join(STORAGE_DIR, "receipts", f"{safe_receipt_number}.pdf")

                    setting.last_receipt_number = next_serial
                    bill.receipt_number = receipt_number
                    payment = Payment(
                        receipt_number=receipt_number,
                        flat_id=flat.id,
                        amount_received=bill_amount,
                        payment_date=month_date,
                        payment_mode="CASH",
                        cheque_status="CLEARED",
                        months_covered=f"Maintenance for {month_date.strftime('%b %Y')} (Paid)",
                        is_void=False,
                        created_by=f"IMPORT:{current_user.username}",
                    )
                    db.add(payment)
                    generated_receipts.append({
                        "receipt_number": receipt_number,
                        "flat_id": flat.id,
                        "flat_number": flat.flat_number,
                        "resident_name": resident_for_receipt,
                        "occupancy": occupancy,
                        "payment_date": month_date,
                        "months_covered": payment.months_covered,
                        "amount_paid": bill_amount,
                        "expected_pdf_path": expected_pdf_path,
                    })
                    paid_bills_created += 1
                else:
                    unpaid_bills_created += 1

            if mapping_data.get("pending_due_col") and not has_month_mapping:
                pending_due = _parse_import_amount(
                    row.get(mapping_data["pending_due_col"]),
                    "Pending due",
                    row_number,
                )
                if pending_due and pending_due > 0:
                    opening_bill = db.query(MaintenanceBill).filter(
                        MaintenanceBill.flat_id == flat.id,
                        MaintenanceBill.status == "OPENING_BALANCE",
                    ).first()
                    if not opening_bill:
                        current_month = date.today().replace(day=1)
                        opening_bill = MaintenanceBill(
                            flat_id=flat.id,
                            bill_month=current_month,
                            base_amount=0.0,
                            arrears_amount=pending_due,
                            late_fee=0.0,
                            total_payable=pending_due,
                            amount_paid=0.0,
                            due_date=date(current_month.year, current_month.month, due_day),
                            status="OPENING_BALANCE",
                        )
                        db.add(opening_bill)
                        unpaid_bills_created += 1

            imported_flat_ids.add(flat.id)

        for receipt in generated_receipts:
            remaining_due = sum(
                max(0.0, bill.total_payable - bill.amount_paid)
                for bill in db.query(MaintenanceBill).filter(
                    MaintenanceBill.flat_id == receipt["flat_id"]
                ).all()
            )
            receipt_flat = db.query(Flat).filter(Flat.id == receipt["flat_id"]).first()
            pdf_data = {
                "society_name": setting.society_name or "Rudraksh Society",
                "society_address": setting.society_address or "Ambawadi, Ahmedabad",
                "registration_no": setting.registration_no or "REG/2026/001",
                "receipt_theme_color": setting.receipt_theme_color or "#02AFF8",
                "receipt_footer_note": setting.receipt_footer_note or "Thank you for timely maintenance payment.",
                "receipt_number": receipt["receipt_number"],
                "payment_date": receipt["payment_date"].isoformat(),
                "flat_number": receipt["flat_number"],
                "resident_name": receipt["resident_name"],
                "occupancy_type": receipt["occupancy"],
                "months_covered": receipt["months_covered"],
                "payment_mode": "CASH",
                "reference_no": "Imported historical payment",
                "amount_paid": receipt["amount_paid"],
                "remaining_due": remaining_due,
                "advance_balance": receipt_flat.advance_credit_balance if receipt_flat else 0.0,
            }
            generated_pdf_paths.append(receipt["expected_pdf_path"])
            generate_receipt_pdf(pdf_data)

        description = (
            f"{current_user.username} imported {len(imported_flat_ids)} flats from {uploaded_name}; "
            f"{paid_bills_created} paid bills, {unpaid_bills_created} unpaid bills, "
            f"and {skipped_rows} skipped rows."
        )
        db.add(AuditLog(
            table_name="flats",
            record_id=0,
            action="IMPORT_FLATS",
            description=description,
            old_values=None,
            new_values={
                "imported_flats": len(imported_flat_ids),
                "paid_bills_created": paid_bills_created,
                "unpaid_bills_created": unpaid_bills_created,
                "skipped_rows": skipped_rows,
                "filename": uploaded_name,
            },
            changed_by=current_user.username,
        ))
        db.commit()
    except HTTPException:
        db.rollback()
        for pdf_path in generated_pdf_paths:
            if os.path.exists(pdf_path):
                os.remove(pdf_path)
        raise
    except Exception as exc:
        db.rollback()
        for pdf_path in generated_pdf_paths:
            if os.path.exists(pdf_path):
                os.remove(pdf_path)
        logger.exception("Spreadsheet import failed")
        raise HTTPException(
            status_code=500,
            detail="Spreadsheet import failed; no database changes were committed."
        ) from exc

    return {
        "imported_flats": len(imported_flat_ids),
        "paid_bills_created": paid_bills_created,
        "unpaid_bills_created": unpaid_bills_created,
        "skipped_rows": skipped_rows,
    }

# -----------------------------------------------------------------------------
# Bills Generation Endpoint
# -----------------------------------------------------------------------------
@app.post("/api/bills/generate")
def generate_monthly_bills(
    bill_date: Optional[date] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    setting = db.query(SystemSetting).first()
    self_rate = setting.self_occupied_rate if setting else 500.0
    rented_rate = setting.rented_rate if setting else 800.0
    late_fee_amt = setting.late_fee_amount if setting else 100.0
    due_day = setting.due_day_of_month if setting else 10

    today = bill_date or date.today()
    bill_month_date = date(today.year, today.month, 1)
    due_date = date(today.year, today.month, due_day)

    # 1. Apply late fees on overdue unpaid/partial bills from past months
    overdue_bills = db.query(MaintenanceBill).filter(
        MaintenanceBill.due_date < today,
        MaintenanceBill.status.in_(["UNPAID", "PARTIAL"])
    ).all()

    for ob in overdue_bills:
        if ob.late_fee == 0.0:
            ob.late_fee = late_fee_amt
            ob.total_payable += late_fee_amt

    # 2. Generate new monthly bills for each flat
    flats = db.query(Flat).all()
    created_count = 0

    for f in flats:
        # Check if bill for this month already exists
        existing_bill = db.query(MaintenanceBill).filter(
            MaintenanceBill.flat_id == f.id,
            MaintenanceBill.bill_month == bill_month_date
        ).first()

        if existing_bill:
            continue

        base_amt = rented_rate if f.occupancy_status == "RENTED" else self_rate

        # Calculate total arrears from all past unpaid/partial bills
        past_bills = db.query(MaintenanceBill).filter(
            MaintenanceBill.flat_id == f.id,
            MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"])
        ).all()
        arrears = sum(max(0.0, b.total_payable - b.amount_paid) for b in past_bills)

        total_payable = base_amt + arrears
        amount_paid = 0.0
        status_val = "UNPAID"

        # Auto-adjust advance credit balance
        if f.advance_credit_balance > 0:
            if f.advance_credit_balance >= total_payable:
                f.advance_credit_balance -= total_payable
                amount_paid = total_payable
                status_val = "PAID"
            else:
                amount_paid = f.advance_credit_balance
                f.advance_credit_balance = 0.0
                status_val = "PARTIAL"

        bill = MaintenanceBill(
            flat_id=f.id,
            bill_month=bill_month_date,
            base_amount=base_amt,
            arrears_amount=arrears,
            late_fee=0.0,
            total_payable=total_payable,
            amount_paid=amount_paid,
            due_date=due_date,
            status=status_val
        )
        db.add(bill)
        created_count += 1

    db.commit()
    log_audit(db, "maintenance_bills", 0, "GENERATE_BILLS", None, {"month": str(bill_month_date), "created": created_count}, current_user.username)
    return {"message": f"Generated {created_count} monthly bills for {bill_month_date.strftime('%B %Y')}"}

# -----------------------------------------------------------------------------
# Payments Endpoint
# -----------------------------------------------------------------------------
@app.post("/api/payments")
def record_payment(
    req: PaymentCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    flat = db.query(Flat).filter(Flat.id == req.flat_id).first()
    if not flat:
        raise HTTPException(status_code=404, detail="Flat not found")

    pay_date = req.payment_date or date.today()
    amt_received = float(req.amount_received)

    all_bills = db.query(MaintenanceBill).filter(
        MaintenanceBill.flat_id == flat.id
    ).order_by(MaintenanceBill.bill_month.asc()).all()
    total_unpaid_dues = sum(
        max(0.0, bill.total_payable - bill.amount_paid)
        for bill in all_bills
    )
    if total_unpaid_dues == 0 and not req.allow_advance:
        raise HTTPException(
            status_code=400,
            detail='Maintenance for all generated months is already PAID. Tick "Collect as Advance Payment" if paying for upcoming months.'
        )

    setting = db.query(SystemSetting).first()
    prefix = setting.receipt_prefix if setting and setting.receipt_prefix else "SOC/2026-27/"
    next_num = (setting.last_receipt_number + 1) if setting and setting.last_receipt_number else 1
    receipt_number = f"{prefix}{next_num:04d}"
    if setting:
        setting.last_receipt_number = next_num

    # Get Resident Info for Receipt & WhatsApp
    residents = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.is_active == True).all()
    active_resident = next((r for r in residents if r.receive_whatsapp_bills), None) or (residents[0] if residents else None)
    res_name = active_resident.full_name if active_resident else "N/A"
    wa_num = active_resident.whatsapp_number if active_resident else ""

    # Apply payment to unpaid/partial maintenance bills in FIFO order (oldest first)
    unpaid_bills = [
        bill for bill in all_bills
        if max(0.0, bill.total_payable - bill.amount_paid) > 0
    ]

    rem_amount = amt_received
    month_allocations = []

    for b in unpaid_bills:
        due = b.total_payable - b.amount_paid
        month_label = b.bill_month.strftime("%b %Y")
        if rem_amount >= due:
            b.amount_paid += due
            rem_amount -= due
            b.status = "PAID"
            b.paid_date = pay_date
            b.receipt_number = receipt_number
            month_allocations.append(f"{month_label} (Paid)")
        elif rem_amount > 0:
            b.amount_paid += rem_amount
            rem_amount = 0.0
            b.status = "PARTIAL"
            b.receipt_number = receipt_number
            month_allocations.append(f"{month_label} (Partial)")
            break

    # Overflow goes to advance credit balance
    if rem_amount > 0:
        flat.advance_credit_balance += rem_amount

    # Calculate remaining due for flat
    remaining_due = sum(max(0.0, b.total_payable - b.amount_paid) for b in all_bills)

    # Auto-build months_covered text
    if req.months_covered:
        final_months_covered = str(req.months_covered).replace(chr(0x20B9), "Rs. ")
    elif month_allocations:
        base_alloc_text = ", ".join(month_allocations)
        if rem_amount > 0:
            base_alloc_text += f", Advance (Rs. {rem_amount:,.2f})"
        final_months_covered = f"{base_alloc_text} | Remaining Due: Rs. {remaining_due:,.2f}"
    elif rem_amount > 0:
        final_months_covered = f"Advance Payment (Rs. {rem_amount:,.2f}) | Remaining Due: Rs. {remaining_due:,.2f}"
    else:
        final_months_covered = f"Maintenance | Remaining Due: Rs. {remaining_due:,.2f}"

    # Record Payment
    effective_ref = req.upi_reference or req.transaction_ref
    payment = Payment(
        receipt_number=receipt_number,
        flat_id=flat.id,
        amount_received=amt_received,
        payment_date=pay_date,
        payment_mode=req.payment_mode,
        cheque_number=req.cheque_number,
        bank_name=req.bank_name,
        cheque_status="PENDING" if req.payment_mode == "CHEQUE" else "CLEARED",
        transaction_ref=effective_ref,
        upi_reference=req.upi_reference or (req.transaction_ref if req.payment_mode == "UPI" else None),
        months_covered=final_months_covered,
        is_void=False,
        created_by=current_user.username
    )
    db.add(payment)
    db.commit()

    # Generate PDF Receipt using dynamic settings
    pdf_data = {
        "society_name": setting.society_name if setting and setting.society_name else "Rudraksh Society",
        "society_address": setting.society_address if setting and setting.society_address else "Ambawadi, Ahmedabad",
        "registration_no": setting.registration_no if setting and setting.registration_no else "REG/2026/001",
        "receipt_theme_color": setting.receipt_theme_color if setting and setting.receipt_theme_color else "#02AFF8",
        "receipt_footer_note": setting.receipt_footer_note if setting and setting.receipt_footer_note else "Thank you for timely maintenance payment.",
        "receipt_number": receipt_number,
        "payment_date": str(pay_date),
        "flat_number": flat.flat_number,
        "resident_name": res_name,
        "occupancy_type": flat.occupancy_status,
        "months_covered": final_months_covered,
        "payment_mode": req.payment_mode,
        "reference_no": effective_ref or req.cheque_number or "N/A",
        "amount_paid": amt_received,
        "remaining_due": remaining_due,
        "advance_balance": flat.advance_credit_balance
    }
    generate_receipt_pdf(pdf_data)
    receipt_url = build_receipt_url(receipt_number)

    # Pre-filled WhatsApp Link
    wa_message = f"Hello {res_name}, thank you for your payment of Rs. {amt_received:,.2f} for Flat {flat.flat_number}. Receipt No: {receipt_number}. Remaining Dues: Rs. {remaining_due:,.2f}."
    encoded_msg = urllib.parse.quote(wa_message)
    whatsapp_url = f"https://wa.me/{wa_num}?text={encoded_msg}" if wa_num else ""

    # Human-readable AuditLog description
    audit_desc = f"{current_user.username} recorded ₹{amt_received:,.2f} ({req.payment_mode}) for Flat {flat.flat_number} ({res_name}) and generated Receipt {receipt_number}"
    log_audit(
        db=db,
        table_name="payments",
        record_id=payment.id,
        action="CREATE_PAYMENT",
        old_values=None,
        new_values={"receipt_number": receipt_number, "amount": amt_received, "mode": req.payment_mode},
        user_id=current_user.username,
        description=audit_desc
    )

    return {
        "message": "Payment recorded successfully",
        "receipt_number": receipt_number,
        "receipt_url": receipt_url,
        "pdf_url": receipt_url,
        "whatsapp_url": whatsapp_url
    }

@app.put("/api/payments/{payment_id}/cheque-status")
def update_cheque_status(
    payment_id: int,
    req: ChequeStatusUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment not found")

    old_status = payment.cheque_status
    payment.cheque_status = req.cheque_status
    db.commit()

    log_audit(db, "payments", payment.id, "UPDATE_CHEQUE_STATUS", {"cheque_status": old_status}, {"cheque_status": req.cheque_status}, current_user.username)
    return {"message": f"Cheque status updated to {req.cheque_status}"}

@app.post("/api/payments/{payment_id}/void")
def void_payment(
    payment_id: int,
    req: VoidPaymentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ADMIN_ROLE)
):
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment not found")
    if payment.is_void:
        raise HTTPException(status_code=400, detail="Payment is already voided")

    payment.is_void = True
    payment.void_reason = req.void_reason
    db.commit()

    log_audit(db, "payments", payment.id, "VOID_PAYMENT", {"is_void": False}, {"is_void": True, "reason": req.void_reason}, current_user.username)
    return {"message": "Payment receipt voided successfully"}

# -----------------------------------------------------------------------------
# Expenses & Transfers Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/expenses")
def get_expenses(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    return db.query(Expense).order_by(Expense.expense_date.desc()).all()

@app.post("/api/expenses")
def create_expense(
    voucher_number: str = Form(...),
    expense_date: date = Form(...),
    category: str = Form(...),
    amount: float = Form(...),
    payment_mode: str = Form(...),
    vendor_name: Optional[str] = Form(None),
    description: Optional[str] = Form(None),
    reference_no: Optional[str] = Form(None),
    financial_year: Optional[str] = Form(None),
    file: Optional[UploadFile] = File(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    attachment_path = None
    if file:
        file_ext = os.path.splitext(file.filename)[1]
        safe_vouch = voucher_number.replace("/", "_").replace("\\", "_")
        filename = f"{safe_vouch}{file_ext}"
        filepath = os.path.join(STORAGE_DIR, "expenses", filename)
        with open(filepath, "wb") as f:
            f.write(file.file.read())
        attachment_path = f"/storage/expenses/{filename}"

    expense = Expense(
        voucher_number=voucher_number,
        expense_date=expense_date,
        category=category,
        vendor_name=vendor_name,
        description=description,
        amount=amount,
        payment_mode=payment_mode,
        reference_no=reference_no,
        attachment_path=attachment_path,
        financial_year=financial_year or "2026-27",
        created_by=current_user.username
    )
    db.add(expense)
    db.commit()

    log_audit(db, "expenses", expense.id, "CREATE_EXPENSE", None, {"voucher_number": voucher_number, "amount": amount}, current_user.username)
    return {"message": "Expense recorded successfully", "id": expense.id}

@app.post("/api/transfers")
def create_transfer(
    req: TransferCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    transfer = CashBankTransfer(
        transfer_date=req.transfer_date,
        transfer_type=req.transfer_type,
        amount=req.amount,
        notes=req.notes,
        created_by=current_user.username
    )
    db.add(transfer)
    db.commit()

    log_audit(db, "cash_bank_transfers", transfer.id, "CREATE_TRANSFER", None, {"type": req.transfer_type, "amount": req.amount}, current_user.username)
    return {"message": "Cash/Bank transfer logged successfully"}

# -----------------------------------------------------------------------------
# Reports CA-Export Endpoint
# -----------------------------------------------------------------------------
@app.get("/api/reports/ca-export")
def export_ca_report(
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    output = io.BytesIO()
    with pd.ExcelWriter(output, engine="openpyxl") as writer:
        # 1. Income & Expense Summary
        payments = db.query(Payment).filter(Payment.is_void == False, Payment.cheque_status != "BOUNCED").all()
        expenses = db.query(Expense).all()

        total_income = sum(p.amount_received for p in payments)
        total_expense = sum(e.amount for e in expenses)
        net_surplus = total_income - total_expense

        summary_df = pd.DataFrame([
            {"Metric": "Total Maintenance Income Received", "Amount (Rs.)": total_income},
            {"Metric": "Total Expenses Incurred", "Amount (Rs.)": total_expense},
            {"Metric": "Net Surplus / (Deficit)", "Amount (Rs.)": net_surplus}
        ])
        summary_df.to_excel(writer, sheet_name="Income_Expense_Summary", index=False)

        # 2. Receipt Register
        receipts_data = []
        for p in payments:
            flat = db.query(Flat).filter(Flat.id == p.flat_id).first()
            receipts_data.append({
                "Receipt No": p.receipt_number,
                "Flat Number": flat.flat_number if flat else "",
                "Payment Date": str(p.payment_date),
                "Amount Received": p.amount_received,
                "Payment Mode": p.payment_mode,
                "Ref/Cheque No": p.transaction_ref or p.cheque_number or "",
                "Cheque Status": p.cheque_status,
                "Months Covered": p.months_covered,
                "Created By": p.created_by
            })
        pd.DataFrame(receipts_data).to_excel(writer, sheet_name="Receipt_Register", index=False)

        # 3. Expense Register
        expenses_data = []
        for e in expenses:
            expenses_data.append({
                "Voucher No": e.voucher_number,
                "Expense Date": str(e.expense_date),
                "Category": e.category,
                "Vendor Name": e.vendor_name,
                "Description": e.description,
                "Amount": e.amount,
                "Payment Mode": e.payment_mode,
                "Financial Year": e.financial_year,
                "Created By": e.created_by
            })
        pd.DataFrame(expenses_data).to_excel(writer, sheet_name="Expense_Register", index=False)

        # 4. Member Closing Dues / Advances
        flats = db.query(Flat).all()
        members_data = []
        for f in flats:
            bills = db.query(MaintenanceBill).filter(MaintenanceBill.flat_id == f.id).all()
            pending_dues = sum(max(0.0, b.total_payable - b.amount_paid) for b in bills)
            members_data.append({
                "Flat Number": f.flat_number,
                "Occupancy Status": f.occupancy_status,
                "Closing Pending Dues": pending_dues,
                "Closing Advance Credit": f.advance_credit_balance
            })
        pd.DataFrame(members_data).to_excel(writer, sheet_name="Member_Balances", index=False)

        # 5. Audit Log
        logs = db.query(AuditLog).order_by(AuditLog.changed_at.desc()).all()
        logs_data = []
        for l in logs:
            logs_data.append({
                "Timestamp": str(l.changed_at),
                "Table Name": l.table_name,
                "Record ID": l.record_id,
                "Action": l.action,
                "Changed By": l.changed_by,
                "Old Values": str(l.old_values) if l.old_values else "",
                "New Values": str(l.new_values) if l.new_values else ""
            })
        pd.DataFrame(logs_data).to_excel(writer, sheet_name="Audit_Log", index=False)

    output.seek(0)
    headers = {'Content-Disposition': 'attachment; filename="Society_Year_End_CA_Report.xlsx"'}
    return StreamingResponse(output, headers=headers, media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")

# -----------------------------------------------------------------------------
# Settings & Audit Logs Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/settings")
def get_settings(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    setting = db.query(SystemSetting).first()
    return setting

@app.put("/api/settings")
def update_settings(
    req: SettingUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ADMIN_ROLE)
):
    setting = db.query(SystemSetting).first()
    if not setting:
        setting = SystemSetting()
        db.add(setting)

    old_values = {
        "society_name": setting.society_name,
        "self_occupied_rate": setting.self_occupied_rate,
        "rented_rate": setting.rented_rate,
        "late_fee_amount": setting.late_fee_amount,
        "due_day_of_month": setting.due_day_of_month,
        "receipt_prefix": setting.receipt_prefix,
        "last_receipt_number": setting.last_receipt_number
    }

    if req.society_name is not None:
        setting.society_name = req.society_name
    if req.society_address is not None:
        setting.society_address = req.society_address
    if req.registration_no is not None:
        setting.registration_no = req.registration_no
    if req.receipt_theme_color is not None:
        setting.receipt_theme_color = req.receipt_theme_color
    if req.receipt_footer_note is not None:
        setting.receipt_footer_note = req.receipt_footer_note
    if req.self_occupied_rate is not None:
        setting.self_occupied_rate = req.self_occupied_rate
    if req.rented_rate is not None:
        setting.rented_rate = req.rented_rate
    if req.late_fee_amount is not None:
        setting.late_fee_amount = req.late_fee_amount
    if req.due_day_of_month is not None:
        setting.due_day_of_month = req.due_day_of_month
    if req.receipt_prefix is not None:
        setting.receipt_prefix = req.receipt_prefix
    if req.next_receipt_serial_no is not None:
        if req.next_receipt_serial_no < 1:
            raise HTTPException(status_code=400, detail="Next receipt serial number must be at least 1")
        setting.last_receipt_number = req.next_receipt_serial_no - 1

    db.commit()
    log_audit(db, "system_settings", setting.id, "UPDATE_SETTINGS", old_values, req.dict(exclude_unset=True), current_user.username)
    return {"message": "Settings updated successfully"}

@app.get("/api/audit-logs")
def get_audit_logs(
    db: Session = Depends(get_db),
    current_user: User = Depends(ADMIN_ROLE)
):
    return db.query(AuditLog).order_by(AuditLog.changed_at.desc()).all()

# -----------------------------------------------------------------------------
# Advanced Maintenance & Committee Management Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/flats/{flat_id}/ledger")
def get_flat_ledger(
    flat_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    flat = db.query(Flat).filter(Flat.id == flat_id).first()
    if not flat:
        raise HTTPException(status_code=404, detail="Flat not found")

    residents = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.is_active == True).all()
    resident_list = [
        {
            "id": r.id,
            "full_name": r.full_name,
            "role": r.role,
            "whatsapp_number": r.whatsapp_number,
            "email": r.email,
            "receive_whatsapp_bills": r.receive_whatsapp_bills
        }
        for r in residents
    ]

    bills = db.query(MaintenanceBill).filter(MaintenanceBill.flat_id == flat.id).order_by(MaintenanceBill.bill_month.desc()).all()
    total_pending_dues = sum(max(0.0, b.total_payable - b.amount_paid) for b in bills)

    payments = db.query(Payment).filter(Payment.flat_id == flat.id).order_by(Payment.payment_date.desc(), Payment.id.desc()).all()

    bill_list = [
        {
            "id": b.id,
            "flat_id": b.flat_id,
            "bill_month": str(b.bill_month),
            "month": b.bill_month.strftime("%Y-%m"),
            "amount": b.total_payable,
            "base_amount": b.base_amount,
            "arrears_amount": b.arrears_amount,
            "late_fee": b.late_fee,
            "total_payable": b.total_payable,
            "amount_paid": b.amount_paid,
            "due_date": str(b.due_date),
            "status": b.status,
            "paid_date": str(b.paid_date) if b.paid_date else None,
            "receipt_number": b.receipt_number
        }
        for b in bills
    ]

    payment_list = [
        {
            "id": p.id,
            "receipt_number": p.receipt_number,
            "flat_id": p.flat_id,
            "amount_received": p.amount_received,
            "payment_date": str(p.payment_date),
            "receipt_url": build_receipt_url(p.receipt_number),
            "payment_mode": p.payment_mode,
            "cheque_number": p.cheque_number,
            "bank_name": p.bank_name,
            "cheque_status": p.cheque_status,
            "transaction_ref": p.transaction_ref,
            "months_covered": p.months_covered,
            "is_void": p.is_void,
            "void_reason": p.void_reason,
            "created_by": p.created_by
        }
        for p in payments
    ]

    return {
        "flat": {
            "id": flat.id,
            "block": flat.block,
            "flat_number": flat.flat_number,
            "flat_type": flat.flat_type,
            "occupancy_status": flat.occupancy_status,
            "advance_credit_balance": flat.advance_credit_balance
        },
        "active_residents": resident_list,
        "total_pending_dues": float(total_pending_dues),
        "advance_credit_balance": float(flat.advance_credit_balance),
        "bills": bill_list,
        "payments": payment_list
    }

@app.get("/api/defaulters")
def get_defaulters(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    flats = db.query(Flat).all()
    defaulters = []

    for f in flats:
        unpaid_bills = db.query(MaintenanceBill).filter(
            MaintenanceBill.flat_id == f.id,
            MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"]),
            (MaintenanceBill.total_payable - MaintenanceBill.amount_paid) > 0
        ).order_by(MaintenanceBill.bill_month.asc()).all()

        if not unpaid_bills:
            continue

        total_due = sum(b.total_payable - b.amount_paid for b in unpaid_bills)
        overdue_months_count = len(unpaid_bills)

        residents = db.query(Resident).filter(Resident.flat_id == f.id, Resident.is_active == True).all()
        primary_resident = next((r for r in residents if r.receive_whatsapp_bills), None) or (residents[0] if residents else None)

        resident_name = primary_resident.full_name if primary_resident else "N/A"
        whatsapp_number = primary_resident.whatsapp_number if primary_resident else ""

        wa_url = ""
        if whatsapp_number:
            msg = f"Dear {resident_name}, this is a reminder regarding pending maintenance dues of Rs. {total_due:,.2f} for Flat {f.flat_number} ({overdue_months_count} month(s) overdue). Kindly clear the payment at the earliest."
            encoded_msg = urllib.parse.quote(msg)
            wa_url = f"https://wa.me/{whatsapp_number}?text={encoded_msg}"

        defaulters.append({
            "flat_id": f.id,
            "flat_number": f.flat_number,
            "resident_name": resident_name,
            "whatsapp_number": whatsapp_number,
            "total_due": float(total_due),
            "overdue_months_count": overdue_months_count,
            "whatsapp_reminder_url": wa_url
        })

    return defaulters

@app.get("/api/payments")
def get_payments(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    payments = db.query(Payment).order_by(Payment.payment_date.desc(), Payment.id.desc()).all()
    result = []

    for p in payments:
        flat = db.query(Flat).filter(Flat.id == p.flat_id).first()
        flat_number = flat.flat_number if flat else "N/A"

        resident_name = "N/A"
        if flat:
            residents = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.is_active == True).all()
            primary_res = next((r for r in residents if r.receive_whatsapp_bills), None) or (residents[0] if residents else None)
            if primary_res:
                resident_name = primary_res.full_name

        result.append({
            "id": p.id,
            "receipt_number": p.receipt_number,
            "flat_id": p.flat_id,
            "flat_number": flat_number,
            "resident_name": resident_name,
            "amount_received": p.amount_received,
            "payment_date": str(p.payment_date),
            "receipt_url": build_receipt_url(p.receipt_number),
            "payment_mode": p.payment_mode,
            "cheque_number": p.cheque_number,
            "bank_name": p.bank_name,
            "cheque_status": p.cheque_status,
            "transaction_ref": p.transaction_ref,
            "months_covered": p.months_covered,
            "is_void": p.is_void,
            "void_reason": p.void_reason,
            "created_by": p.created_by
        })

    return result

@app.get("/api/users")
def get_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(ADMIN_ROLE)
):
    users = db.query(User).all()
    return [
        {
            "id": u.id,
            "username": u.username,
            "role": u.role,
            "flat_id": u.flat_id,
            "is_active": u.is_active
        }
        for u in users
    ]

@app.post("/api/users")
def create_user(
    req: UserCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ADMIN_ROLE)
):
    existing_user = db.query(User).filter(User.username == req.username).first()
    if existing_user:
        raise HTTPException(status_code=400, detail="Username already exists")

    hashed_pw = get_password_hash(req.password)
    user = User(
        username=req.username,
        password_hash=hashed_pw,
        role=req.role,
        flat_id=req.flat_id,
        is_active=True
    )
    db.add(user)
    db.commit()

    log_audit(db, "users", user.id, "CREATE_USER", None, {"username": user.username, "role": user.role}, current_user.username)
    return {
        "message": "User created successfully",
        "user": {
            "id": user.id,
            "username": user.username,
            "role": user.role,
            "flat_id": user.flat_id,
            "is_active": user.is_active
        }
    }

@app.get("/api/analytics/monthly")
def get_monthly_analytics(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    payments = db.query(Payment).filter(Payment.is_void == False, Payment.cheque_status != "BOUNCED").all()
    expenses = db.query(Expense).all()

    monthly_stats = {}

    for p in payments:
        month_key = p.payment_date.strftime("%Y-%m")
        if month_key not in monthly_stats:
            monthly_stats[month_key] = {
                "month": month_key,
                "total_collection": 0.0,
                "total_expenses": 0.0,
                "payment_modes": {"CASH": 0.0, "UPI": 0.0, "CHEQUE": 0.0}
            }
        monthly_stats[month_key]["total_collection"] += p.amount_received
        mode = p.payment_mode.upper() if p.payment_mode else "CASH"
        if mode in monthly_stats[month_key]["payment_modes"]:
            monthly_stats[month_key]["payment_modes"][mode] += p.amount_received
        else:
            monthly_stats[month_key]["payment_modes"][mode] = p.amount_received

    for e in expenses:
        month_key = e.expense_date.strftime("%Y-%m")
        if month_key not in monthly_stats:
            monthly_stats[month_key] = {
                "month": month_key,
                "total_collection": 0.0,
                "total_expenses": 0.0,
                "payment_modes": {"CASH": 0.0, "UPI": 0.0, "CHEQUE": 0.0}
            }
        monthly_stats[month_key]["total_expenses"] += e.amount

    sorted_months = sorted(monthly_stats.values(), key=lambda x: x["month"])
    return sorted_months

# -----------------------------------------------------------------------------
# Categories & Other Income Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/categories")
def get_categories(
    type: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    query = db.query(Category)
    if type:
        query = query.filter(Category.type == type.upper())
    return query.order_by(Category.name.asc()).all()

@app.post("/api/categories")
def create_category(
    req: CategoryCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(COMMITTEE_ROLES)
):
    cat_type = req.type.upper()
    if cat_type not in ["EXPENSE", "INCOME"]:
        raise HTTPException(status_code=400, detail="Type must be EXPENSE or INCOME")

    existing = db.query(Category).filter(Category.name == req.name).first()
    if existing:
        raise HTTPException(status_code=400, detail="Category name already exists")

    category = Category(name=req.name, type=cat_type)
    db.add(category)
    db.commit()

    log_audit(
        db=db,
        table_name="categories",
        record_id=category.id,
        action="CREATE_CATEGORY",
        new_values={"name": category.name, "type": category.type},
        user_id=current_user.username,
        description=f"{current_user.username} created new {cat_type} category '{category.name}'"
    )
    return {"message": "Category created successfully", "category": {"id": category.id, "name": category.name, "type": category.type}}

@app.get("/api/other-income")
def get_other_incomes(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    return db.query(OtherIncome).order_by(OtherIncome.income_date.desc(), OtherIncome.id.desc()).all()

@app.post("/api/other-income")
def create_other_income(
    req: OtherIncomeCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    setting = db.query(SystemSetting).first()
    prefix = setting.receipt_prefix if setting and setting.receipt_prefix else "SOC/2026-27/"
    next_num = (setting.last_receipt_number + 1) if setting and setting.last_receipt_number else 1

    formatted_num = f"{next_num:04d}"
    receipt_number = f"{prefix}INC-{formatted_num}"

    if setting:
        setting.last_receipt_number = next_num

    inc_date = req.income_date or date.today()
    other_income = OtherIncome(
        receipt_number=receipt_number,
        income_date=inc_date,
        category=req.category,
        received_from=req.received_from,
        description=req.description,
        amount=req.amount,
        payment_mode=req.payment_mode.upper(),
        created_by=current_user.username
    )
    db.add(other_income)
    db.commit()

    desc_sentence = f"{current_user.username} recorded other income of ₹{req.amount:,.2f} ({req.payment_mode}) from {req.received_from} under '{req.category}' (Receipt {receipt_number})"
    log_audit(
        db=db,
        table_name="other_incomes",
        record_id=other_income.id,
        action="CREATE_OTHER_INCOME",
        new_values={"receipt_number": receipt_number, "amount": req.amount, "mode": req.payment_mode, "category": req.category},
        user_id=current_user.username,
        description=desc_sentence
    )

    return {
        "message": "Other income recorded successfully",
        "receipt_number": receipt_number,
        "id": other_income.id
    }

@app.get("/api/reports/defaulters-pdf")
def export_defaulters_pdf(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    setting = db.query(SystemSetting).first()
    flats = db.query(Flat).all()
    defaulters = []

    for f in flats:
        unpaid_bills = db.query(MaintenanceBill).filter(
            MaintenanceBill.flat_id == f.id,
            MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"]),
            (MaintenanceBill.total_payable - MaintenanceBill.amount_paid) > 0
        ).order_by(MaintenanceBill.bill_month.asc()).all()

        if not unpaid_bills:
            continue

        total_due = sum(b.total_payable - b.amount_paid for b in unpaid_bills)
        overdue_months_count = len(unpaid_bills)

        residents = db.query(Resident).filter(Resident.flat_id == f.id, Resident.is_active == True).all()
        primary_resident = next((r for r in residents if r.receive_whatsapp_bills), None) or (residents[0] if residents else None)

        resident_name = primary_resident.full_name if primary_resident else "N/A"
        whatsapp_number = primary_resident.whatsapp_number if primary_resident else ""

        defaulters.append({
            "flat_id": f.id,
            "flat_number": f.flat_number,
            "resident_name": resident_name,
            "whatsapp_number": whatsapp_number,
            "total_due": float(total_due),
            "overdue_months_count": overdue_months_count
        })

    society_info = {
        "society_name": setting.society_name if setting and setting.society_name else "Rudraksh Society",
        "society_address": setting.society_address if setting and setting.society_address else "Ambawadi, Ahmedabad",
        "registration_no": setting.registration_no if setting and setting.registration_no else "REG/2026/001",
        "receipt_theme_color": setting.receipt_theme_color if setting and setting.receipt_theme_color else "#02AFF8"
    }

    pdf_path = generate_defaulters_pdf(defaulters, society_info)
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename="Rudraksh_Society_Defaulters_Notice.pdf"
    )


