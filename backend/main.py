import calendar
import io
import json
import logging
import math
import mimetypes
import os
import re
import urllib.parse
from datetime import date, datetime, timedelta
from typing import List, Literal, Optional

import pandas as pd
from fastapi import Depends, FastAPI, File, Form, HTTPException, UploadFile, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy import and_, case, func, inspect, or_, text
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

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
from backend.pdf_generator import (
    generate_receipt_pdf,
    generate_defaulters_pdf,
    generate_flat_statement_pdf,
    generate_expense_voucher_pdf,
)

logger = logging.getLogger(__name__)

Base.metadata.create_all(bind=engine)


def ensure_schema_columns():
    if engine is None:
        return

    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    with engine.begin() as connection:
        if "maintenance_bills" in existing_tables:
            bill_cols = {c["name"] for c in inspector.get_columns("maintenance_bills")}
            if "paid_date" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN paid_date DATE"))
            if "receipt_number" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN receipt_number VARCHAR(100)"))
            if "late_fee_waived" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN late_fee_waived BOOLEAN DEFAULT FALSE"))
            if "late_fee_waiver_reason" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN late_fee_waiver_reason VARCHAR(500)"))
            if "late_fee_waived_by" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN late_fee_waived_by VARCHAR(150)"))
            if "late_fee_waived_at" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN late_fee_waived_at TIMESTAMP"))
            if "late_fee_manual" not in bill_cols:
                connection.execute(text("ALTER TABLE maintenance_bills ADD COLUMN late_fee_manual BOOLEAN DEFAULT FALSE"))

        if "system_settings" in existing_tables:
            setting_cols = {c["name"] for c in inspector.get_columns("system_settings")}
            if "society_upi_id" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN society_upi_id VARCHAR(255)"))
            if "late_fee_enabled" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN late_fee_enabled BOOLEAN DEFAULT TRUE"))
            if "grace_period_days" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN grace_period_days INTEGER DEFAULT 10"))
            if "late_fee_frequency" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN late_fee_frequency VARCHAR(50) DEFAULT 'ONCE_PER_BILL'"))
            if "receipt_paper_size" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN receipt_paper_size VARCHAR(10) DEFAULT 'A4'"))
            if "authorized_signatory_label" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN authorized_signatory_label VARCHAR(150) DEFAULT 'Authorized Signatory'"))
            if "society_logo_data" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN society_logo_data TEXT"))
            if "signature_image_data" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN signature_image_data TEXT"))
            if "stamp_image_data" not in setting_cols:
                connection.execute(text("ALTER TABLE system_settings ADD COLUMN stamp_image_data TEXT"))
            connection.execute(text("UPDATE system_settings SET late_fee_enabled = TRUE WHERE late_fee_enabled IS NULL"))
            connection.execute(text("UPDATE system_settings SET grace_period_days = 10 WHERE grace_period_days IS NULL"))
            connection.execute(text("UPDATE system_settings SET late_fee_frequency = 'ONCE_PER_BILL' WHERE late_fee_frequency IS NULL"))
            connection.execute(text("UPDATE system_settings SET receipt_paper_size = 'A4' WHERE receipt_paper_size IS NULL"))
            connection.execute(text("UPDATE system_settings SET authorized_signatory_label = 'Authorized Signatory' WHERE authorized_signatory_label IS NULL"))

        if "flats" in existing_tables:
            flat_cols = {c["name"] for c in inspector.get_columns("flats")}
            if "last_reminded_at" not in flat_cols:
                connection.execute(text("ALTER TABLE flats ADD COLUMN last_reminded_at TIMESTAMP"))

        if "payments" in existing_tables:
            payment_cols = {c["name"] for c in inspector.get_columns("payments")}
            if "allocations" not in payment_cols:
                connection.execute(text("ALTER TABLE payments ADD COLUMN allocations JSON"))
            added_settlement = False
            if "settlement_status" not in payment_cols:
                connection.execute(text("ALTER TABLE payments ADD COLUMN settlement_status VARCHAR(30) DEFAULT 'PAID'"))
                added_settlement = True
            if "advance_remaining" not in payment_cols:
                connection.execute(text("ALTER TABLE payments ADD COLUMN advance_remaining FLOAT DEFAULT 0.0"))
                added_settlement = True
            if added_settlement:
                connection.execute(text("UPDATE payments SET settlement_status = 'PAID' WHERE settlement_status IS NULL"))
                connection.execute(text("UPDATE payments SET advance_remaining = 0.0 WHERE advance_remaining IS NULL"))

    # Run backfill AFTER engine.begin() commits and releases ALTER TABLE locks
    if "payments" in existing_tables:
        _backfill_advance_settlement_status()


def _backfill_advance_settlement_status():
    """One-time safe backfill so existing unadjusted advance payments get settlement_status='ADVANCE'."""
    db = SessionLocal()
    try:
        null_rows = db.query(Payment).filter(
            or_(Payment.settlement_status == None, Payment.advance_remaining == None)
        ).all()
        for row in null_rows:
            if row.settlement_status is None:
                row.settlement_status = "PAID"
            if row.advance_remaining is None:
                row.advance_remaining = 0.0

        # Only infer ADVANCE from flat.advance_credit_balance when no payment already carries advance_remaining
        already_tracked = db.query(Payment.id).filter(Payment.advance_remaining > 0.001).first()
        if not already_tracked:
            flats_with_adv = db.query(Flat).filter(Flat.advance_credit_balance > 0.001).all()
            for flat in flats_with_adv:
                rem = round(float(flat.advance_credit_balance or 0.0), 2)
                active_payments = (
                    db.query(Payment)
                    .filter(
                        Payment.flat_id == flat.id,
                        Payment.is_void == False,
                        Payment.cheque_status != "BOUNCED",
                    )
                    .order_by(Payment.payment_date.desc(), Payment.id.desc())
                    .all()
                )
                advance_candidates = [
                    p for p in active_payments
                    if (isinstance(p.allocations, dict) and float(p.allocations.get("advance_added") or 0.0) > 0)
                    or "advance" in str(p.months_covered or "").lower()
                ]
                ordered_candidates = advance_candidates or active_payments
                for pay in ordered_candidates:
                    if rem <= 0.001:
                        break
                    cap = (
                        float(pay.allocations.get("advance_added") or 0.0)
                        if isinstance(pay.allocations, dict) and float(pay.allocations.get("advance_added") or 0.0) > 0
                        else float(pay.amount_received or 0.0)
                    )
                    if cap <= 0.001:
                        continue
                    take = round(min(rem, cap), 2)
                    pay.advance_remaining = take
                    pay.settlement_status = "ADVANCE"
                    rem = round(rem - take, 2)
        db.commit()
    except Exception:
        db.rollback()
    finally:
        db.close()


ensure_schema_columns()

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

def build_receipt_url(payment_id: int) -> str:
    return f"/api/payments/{payment_id}/receipt-pdf"


def _normalize_whatsapp_number(raw: Optional[str]) -> str:
    digits = re.sub(r"\D", "", str(raw or ""))
    if not digits:
        return ""
    if len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) == 10:
        return f"91{digits}"
    return digits


def _ensure_non_resident(current_user: User):
    if current_user.role == "RESIDENT":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation not permitted for your user role",
        )


def _ensure_flat_access(current_user: User, flat_id: int):
    if current_user.role == "RESIDENT" and current_user.flat_id != flat_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Operation not permitted for your user role",
        )


def _pick_primary_resident(residents: list) -> Optional[Resident]:
    return next((r for r in residents if r.receive_whatsapp_bills), None) or (residents[0] if residents else None)


def _add_months(month_date: date, count: int) -> date:
    total_months = (month_date.year * 12 + (month_date.month - 1)) + count
    year, month_zero = divmod(total_months, 12)
    return date(year, month_zero + 1, 1)


def _sync_overdue_late_fees(
    bills: list,
    setting: Optional[SystemSetting],
    ref_date: Optional[date] = None,
) -> int:
    enabled = True if (not setting or setting.late_fee_enabled is None) else bool(setting.late_fee_enabled)
    fee_amt = float(setting.late_fee_amount) if setting and setting.late_fee_amount is not None else 100.0
    grace_days = int(setting.grace_period_days) if setting and setting.grace_period_days is not None else 10
    freq = (setting.late_fee_frequency or "ONCE_PER_BILL").upper() if setting else "ONCE_PER_BILL"
    eval_date = ref_date or date.today()
    changed_count = 0

    bills_by_flat = {}
    for bill in bills:
        bills_by_flat.setdefault(bill.flat_id, []).append(bill)

    for flat_bills in bills_by_flat.values():
        flat_bills_sorted = sorted(flat_bills, key=lambda b: (b.bill_month or date.min, b.id or 0))
        has_single_payment_fee = any(
            (b.late_fee_manual or b.status == "PARTIAL")
            and float(b.late_fee or 0.0) > 0
            and (float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) > 0.001
            for b in flat_bills_sorted
        )

        for bill in flat_bills_sorted:
            if bill.status not in ("UNPAID", "PARTIAL"):
                continue
            if bill.late_fee_waived or bill.late_fee_manual:
                continue
            if (float(bill.total_payable or 0.0) - float(bill.amount_paid or 0.0)) <= 0.001:
                continue

            effective_due_date = (bill.due_date + timedelta(days=grace_days)) if bill.due_date else None
            if not enabled or fee_amt <= 0 or not effective_due_date or eval_date <= effective_due_date:
                target_fee = 0.0
            elif freq == "ONCE_PER_PAYMENT":
                if has_single_payment_fee:
                    target_fee = 0.0
                else:
                    target_fee = round(fee_amt, 2)
                    has_single_payment_fee = True
            elif freq == "MONTHLY_RECURRING":
                months_elapsed = (eval_date.year - effective_due_date.year) * 12 + (eval_date.month - effective_due_date.month)
                if eval_date.day > effective_due_date.day:
                    months_elapsed += 1
                target_fee = round(max(1, months_elapsed) * fee_amt, 2)
            else:  # ONCE_PER_BILL
                target_fee = round(fee_amt, 2)

            base_component = round(float(bill.total_payable or 0.0) - float(bill.late_fee or 0.0), 2)
            new_total = round(base_component + target_fee, 2)
            if new_total >= float(bill.amount_paid or 0.0) - 0.001 and abs(float(bill.late_fee or 0.0) - target_fee) > 0.001:
                bill.late_fee = target_fee
                bill.total_payable = new_total
                changed_count += 1

    return changed_count


def _allocate_next_receipt_number(
    db: Session,
    prefix_override: Optional[str] = None,
    suffix: str = "",
) -> tuple:
    setting = db.query(SystemSetting).with_for_update().first()
    if not setting:
        setting = SystemSetting()
        db.add(setting)
        db.flush()
        setting = db.query(SystemSetting).with_for_update().filter(SystemSetting.id == setting.id).first()

    prefix = prefix_override or setting.receipt_prefix or "SOC/2026-27/"
    next_num = int(setting.last_receipt_number or 0) + 1
    while True:
        candidate = f"{prefix}{suffix}{next_num:04d}"
        exists_payment = db.query(Payment.id).filter(Payment.receipt_number == candidate).first()
        exists_income = db.query(OtherIncome.id).filter(OtherIncome.receipt_number == candidate).first()
        if not exists_payment and not exists_income:
            break
        next_num += 1

    setting.last_receipt_number = next_num
    return setting, candidate


def _get_receipt_pdf_path(receipt_number: str) -> str:
    safe_receipt_number = receipt_number.replace("/", "_").replace("\\", "_")
    return os.path.join(STORAGE_DIR, "receipts", f"{safe_receipt_number}.pdf")


def _validate_image_data_url(value: Optional[str], field_label: str) -> Optional[str]:
    if value is None or value == "":
        return None
    val = value.strip()
    if not val:
        return None
    if not re.match(r"^data:image/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$", val, flags=re.IGNORECASE):
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} must be a valid PNG, JPG, or WebP image.",
        )
    if len(val) > 2_800_000:
        raise HTTPException(
            status_code=400,
            detail=f"{field_label} image is too large (max ~2 MB).",
        )
    return val


def _clear_cached_receipt_pdfs():
    receipts_dir = os.path.join(STORAGE_DIR, "receipts")
    if not os.path.isdir(receipts_dir):
        return
    for fname in os.listdir(receipts_dir):
        if fname.lower().endswith(".pdf"):
            try:
                os.remove(os.path.join(receipts_dir, fname))
            except OSError:
                pass


def _format_month_range(month_dates: list) -> str:
    if not month_dates:
        return ""
    if len(month_dates) == 1:
        return month_dates[0].strftime("%b %Y")
    if len(month_dates) == 2:
        return f"{month_dates[0].strftime('%b %Y')}, {month_dates[1].strftime('%b %Y')}"
    return f"{month_dates[0].strftime('%b %Y')} to {month_dates[-1].strftime('%b %Y')}"


def _compute_dynamic_receipt_coverage(
    db: Session,
    payment: Payment,
    flat: Optional[Flat],
    setting: Optional[SystemSetting],
    flat_bills: Optional[list] = None,
    as_of_date: Optional[date] = None,
) -> dict:
    """
    Dynamically computes Paid vs Advance Paid month coverage for a receipt as of `as_of_date`
    (default today). When an advance month starts or is billed, it automatically transitions
    from 'Advance Paid' to 'Paid'.
    """
    eval_date = as_of_date or date.today()
    current_month_date = eval_date.replace(day=1)

    self_rate = float(setting.self_occupied_rate) if setting and setting.self_occupied_rate else 500.0
    rented_rate = float(setting.rented_rate) if setting and setting.rented_rate else 800.0
    monthly_rate = rented_rate if (flat and flat.occupancy_status == "RENTED") else self_rate

    if flat_bills is None:
        flat_bills = (
            db.query(MaintenanceBill)
            .filter(MaintenanceBill.flat_id == payment.flat_id)
            .order_by(MaintenanceBill.bill_month.asc())
            .all()
        )
    bills_by_id = {b.id: b for b in flat_bills}

    initial_items = []
    waived_notes = []
    billed_month_dates = []
    advance_total = 0.0

    if isinstance(payment.allocations, dict):
        for entry in payment.allocations.get("bills") or []:
            bill_obj = bills_by_id.get(entry.get("bill_id"))
            m_date = bill_obj.bill_month if bill_obj and bill_obj.bill_month else None
            m_lbl = entry.get("month_label") or (m_date.strftime("%b %Y") if m_date else "Maintenance")
            if m_date:
                billed_month_dates.append(m_date)
            status_suffix = "Current Month · Paid" if m_date == current_month_date else "Paid"
            base_applied = float(entry.get("base_applied") or 0.0)
            late_applied = float(entry.get("late_fee_applied") or 0.0)
            if base_applied > 0:
                initial_items.append({"description": "Monthly Maintenance Charge", "detail": f"{m_lbl} ({status_suffix})", "amount": base_applied})
            if late_applied > 0:
                initial_items.append({"description": "Late Payment Fee", "detail": f"{m_lbl} ({status_suffix})", "amount": late_applied})
            if base_applied <= 0 and late_applied <= 0 and float(entry.get("amount") or 0.0) > 0:
                initial_items.append({"description": "Monthly Maintenance Charge", "detail": f"{m_lbl} ({status_suffix})", "amount": float(entry.get("amount") or 0.0)})
            if entry.get("late_fee_waived"):
                waived_notes.append(m_lbl)
        advance_total = round(float(payment.allocations.get("advance_added") or 0.0), 2)
    else:
        # Legacy fallback (e.g. payments recorded before allocations JSON existed)
        pay_month_date = payment.payment_date.replace(day=1) if payment.payment_date else current_month_date
        matching_bills = [
            b for b in flat_bills
            if b.receipt_number == payment.receipt_number and b.bill_month and b.bill_month <= pay_month_date
        ]
        matched_sum = 0.0
        max_amt = float(payment.amount_received or 0.0)
        for b in matching_bills:
            if matched_sum >= max_amt - 0.001:
                break
            b_amt = round(min(float(b.total_payable or b.amount_paid or 0.0), max_amt - matched_sum), 2)
            if b_amt <= 0:
                continue
            matched_sum = round(matched_sum + b_amt, 2)
            billed_month_dates.append(b.bill_month)
            m_lbl = b.bill_month.strftime("%b %Y")
            status_suffix = "Current Month · Paid" if b.bill_month == current_month_date else "Paid"
            late_part = min(float(b.late_fee or 0.0), b_amt)
            base_part = round(b_amt - late_part, 2)
            if base_part > 0:
                initial_items.append({"description": "Monthly Maintenance Charge", "detail": f"{m_lbl} ({status_suffix})", "amount": base_part})
            if late_part > 0:
                initial_items.append({"description": "Late Payment Fee", "detail": f"{m_lbl} ({status_suffix})", "amount": late_part})

        rem_amt = round(max(0.0, max_amt - matched_sum), 2)
        has_adv_hint = (
            "advance" in str(payment.months_covered or "").lower()
            or float(payment.advance_remaining or 0.0) > 0.001
            or (rem_amt > 0.001 and not payment.months_covered)
        )
        if rem_amt > 0.001 and has_adv_hint:
            advance_total = rem_amt

    # Expand advance portion into month slices evaluated against current_month_date
    adv_paid_months = []       # Advance months that have arrived/started (m_date <= current_month_date)
    adv_upcoming_months = []   # Future advance months (m_date > current_month_date)
    adv_arrived_items = []
    adv_upcoming_amount = 0.0

    is_active_payment = (not payment.is_void) and (payment.cheque_status != "BOUNCED")
    if advance_total > 0.001 and is_active_payment and monthly_rate > 0:
        anchor_month = max(billed_month_dates) if billed_month_dates else (
            payment.payment_date.replace(day=1) if payment.payment_date else current_month_date
        )
        full_months = int(advance_total // monthly_rate)
        partial_rem = round(advance_total - full_months * monthly_rate, 2)
        total_slices = full_months + (1 if partial_rem > 0.001 else 0)

        for idx in range(1, total_slices + 1):
            m_date = _add_months(anchor_month, idx)
            slice_amt = monthly_rate if idx <= full_months else partial_rem
            m_lbl = m_date.strftime("%b %Y")
            if m_date <= current_month_date:
                adv_paid_months.append(m_date)
                note = f"{m_lbl} ({'Current Month · Paid' if m_date == current_month_date else 'Paid · From Advance'})"
                adv_arrived_items.append({
                    "description": "Monthly Maintenance Charge",
                    "detail": note,
                    "amount": slice_amt,
                })
            else:
                adv_upcoming_months.append(m_date)
                adv_upcoming_amount = round(adv_upcoming_amount + slice_amt, 2)

    line_items = list(initial_items) + adv_arrived_items
    if adv_upcoming_amount > 0.001:
        adv_range = _format_month_range(adv_upcoming_months)
        n_adv = len(adv_upcoming_months)
        adv_detail = f"{adv_range} ({n_adv} Month{'s' if n_adv != 1 else ''} · Advance Paid)" if adv_range else "Upcoming Months (Advance Paid)"
        line_items.append({
            "description": "Advance Maintenance (Advance Paid)",
            "detail": adv_detail,
            "amount": adv_upcoming_amount,
        })
    elif advance_total > 0.001 and not is_active_payment:
        line_items.append({
            "description": "Advance Maintenance Credit",
            "detail": "Voided / Reversed",
            "amount": advance_total,
        })

    all_paid_dates = sorted(set(billed_month_dates + adv_paid_months))
    paid_range_label = _format_month_range(all_paid_dates)
    advance_range_label = _format_month_range(adv_upcoming_months)
    all_covered_dates = sorted(set(all_paid_dates + adv_upcoming_months))
    paid_through_label = all_covered_dates[-1].strftime("%b %Y") if all_covered_dates else ""

    summary_parts = []
    if paid_range_label:
        summary_parts.append(f"{paid_range_label} (Paid)")
    if advance_range_label:
        summary_parts.append(f"{advance_range_label} (Advance Paid)")

    if not is_active_payment:
        dynamic_adv_rem = 0.0
        dynamic_status = "PAID"
    else:
        dynamic_adv_rem = round(adv_upcoming_amount, 2)
        dynamic_status = "ADVANCE" if dynamic_adv_rem > 0.001 else "PAID"

    return {
        "line_items": line_items,
        "waived_note": f"Late fee waived for {', '.join(waived_notes)}." if waived_notes else "",
        "dynamic_settlement_status": dynamic_status,
        "dynamic_advance_remaining": dynamic_adv_rem,
        "months_covered_display": " · ".join(summary_parts) if summary_parts else (payment.months_covered or "Maintenance"),
        "coverage_summary": {
            "paid_months": [d.strftime("%b %Y") for d in all_paid_dates],
            "advance_months": [d.strftime("%b %Y") for d in adv_upcoming_months],
            "paid_range_label": paid_range_label,
            "advance_range_label": advance_range_label,
            "paid_through_label": paid_through_label,
            "upcoming_advance_count": len(adv_upcoming_months),
            "current_month_label": current_month_date.strftime("%b %Y"),
            "current_month_paid": any(d == current_month_date for d in all_covered_dates),
        },
    }


def _generate_payment_receipt_pdf(db: Session, payment: Payment, force_regenerate: bool = False) -> str:
    pdf_path = _get_receipt_pdf_path(payment.receipt_number)
    if not force_regenerate and os.path.exists(pdf_path):
        return pdf_path

    setting = db.query(SystemSetting).first()
    flat = db.query(Flat).filter(Flat.id == payment.flat_id).first()
    residents = (
        db.query(Resident)
        .filter(Resident.flat_id == payment.flat_id, Resident.is_active == True)
        .all()
    )
    active_resident = _pick_primary_resident(residents)
    bills = (
        db.query(MaintenanceBill)
        .filter(MaintenanceBill.flat_id == payment.flat_id)
        .order_by(MaintenanceBill.bill_month.asc())
        .all()
    )
    remaining_due = sum(max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) for b in bills)
    coverage = _compute_dynamic_receipt_coverage(db, payment, flat, setting, flat_bills=bills)

    pdf_data = {
        "society_name": setting.society_name if setting and setting.society_name else "Rudraksh Society",
        "society_address": setting.society_address if setting and setting.society_address else "Ambawadi, Ahmedabad",
        "registration_no": setting.registration_no if setting and setting.registration_no else "REG/2026/001",
        "society_upi_id": setting.society_upi_id if setting else "",
        "receipt_theme_color": setting.receipt_theme_color if setting and setting.receipt_theme_color else "#02AFF8",
        "receipt_footer_note": setting.receipt_footer_note if setting and setting.receipt_footer_note else "Thank you for timely maintenance payment.",
        "receipt_paper_size": setting.receipt_paper_size if setting and setting.receipt_paper_size else "A4",
        "authorized_signatory_label": setting.authorized_signatory_label if setting and setting.authorized_signatory_label else "Authorized Signatory",
        "society_logo_data": setting.society_logo_data if setting else None,
        "signature_image_data": setting.signature_image_data if setting else None,
        "stamp_image_data": setting.stamp_image_data if setting else None,
        "receipt_number": payment.receipt_number,
        "payment_date": str(payment.payment_date),
        "flat_number": flat.flat_number if flat else "N/A",
        "resident_name": active_resident.full_name if active_resident else "N/A",
        "occupancy_type": flat.occupancy_status if flat else "SELF_OCCUPIED",
        "months_covered": coverage["months_covered_display"],
        "coverage_summary": coverage["coverage_summary"],
        "payment_mode": payment.payment_mode,
        "reference_no": payment.upi_reference or payment.transaction_ref or payment.cheque_number or "—",
        "collected_by": payment.created_by or "",
        "amount_paid": float(payment.amount_received or 0.0),
        "remaining_due": float(remaining_due),
        "advance_balance": float(flat.advance_credit_balance) if flat else 0.0,
        "is_void": bool(payment.is_void),
        "void_reason": payment.void_reason,
        "cheque_status": payment.cheque_status,
        "settlement_status": coverage["dynamic_settlement_status"],
        "advance_remaining": coverage["dynamic_advance_remaining"],
    }

    if coverage["line_items"]:
        pdf_data["line_items"] = coverage["line_items"]
    if coverage["waived_note"]:
        pdf_data["waived_note"] = coverage["waived_note"]

    return generate_receipt_pdf(pdf_data)


def _reverse_bill_amount(bill: MaintenanceBill, reverse_amt: float, prev_paid_date: Optional[str] = None, prev_receipt: Optional[str] = None):
    bill.amount_paid = round(max(0.0, float(bill.amount_paid or 0.0) - reverse_amt), 2)
    if bill.amount_paid <= 0.001:
        bill.amount_paid = 0.0
        bill.status = "OPENING_BALANCE" if (float(bill.base_amount or 0.0) == 0.0 and float(bill.arrears_amount or 0.0) > 0.0) else "UNPAID"
        bill.paid_date = None
        bill.receipt_number = None
    elif bill.amount_paid < float(bill.total_payable or 0.0) - 0.001:
        bill.status = "PARTIAL"
        bill.paid_date = date.fromisoformat(prev_paid_date) if prev_paid_date else None
        bill.receipt_number = prev_receipt


def _reverse_payment_allocations(db: Session, payment: Payment):
    flat = db.query(Flat).filter(Flat.id == payment.flat_id).first()
    if isinstance(payment.allocations, dict):
        # Deduct only still-unadjusted advance balance so already-consumed bills are reversed separately below
        if payment.advance_remaining is not None:
            unadjusted_adv = float(payment.advance_remaining or 0.0)
        else:
            unadjusted_adv = float(payment.allocations.get("advance_added") or 0.0)
        if flat and unadjusted_adv > 0:
            flat.advance_credit_balance = round(max(0.0, float(flat.advance_credit_balance or 0.0) - unadjusted_adv), 2)

        bill_entries = list(payment.allocations.get("bills") or []) + list(payment.allocations.get("adjusted_bills") or [])
        bill_ids = [entry.get("bill_id") for entry in bill_entries if entry.get("bill_id")]
        bills_by_id = {
            b.id: b
            for b in db.query(MaintenanceBill).filter(MaintenanceBill.id.in_(bill_ids)).all()
        } if bill_ids else {}

        for entry in reversed(bill_entries):
            bill = bills_by_id.get(entry.get("bill_id"))
            if not bill:
                continue
            _reverse_bill_amount(
                bill,
                float(entry.get("amount") or 0.0),
                entry.get("prev_paid_date"),
                entry.get("prev_receipt_number"),
            )
        payment.advance_remaining = 0.0
        payment.settlement_status = "PAID"
        return

    # Legacy fallback for payments recorded before allocations tracking
    rem_to_reverse = round(float(payment.amount_received or 0.0), 2)
    all_bills = (
        db.query(MaintenanceBill)
        .filter(MaintenanceBill.flat_id == payment.flat_id, MaintenanceBill.amount_paid > 0)
        .order_by(MaintenanceBill.bill_month.desc(), MaintenanceBill.id.desc())
        .all()
    )
    matching_bills = [b for b in all_bills if b.receipt_number == payment.receipt_number]
    other_bills = [b for b in all_bills if b.receipt_number != payment.receipt_number]

    for bill in matching_bills:
        if rem_to_reverse <= 0.001:
            break
        deduct = min(rem_to_reverse, float(bill.amount_paid or 0.0))
        _reverse_bill_amount(bill, deduct)
        rem_to_reverse = round(rem_to_reverse - deduct, 2)

    if rem_to_reverse > 0.001 and flat and float(flat.advance_credit_balance or 0.0) > 0:
        deduct = min(rem_to_reverse, float(flat.advance_credit_balance or 0.0))
        flat.advance_credit_balance = round(float(flat.advance_credit_balance or 0.0) - deduct, 2)
        rem_to_reverse = round(rem_to_reverse - deduct, 2)

    for bill in other_bills:
        if rem_to_reverse <= 0.001:
            break
        deduct = min(rem_to_reverse, float(bill.amount_paid or 0.0))
        _reverse_bill_amount(bill, deduct)
        rem_to_reverse = round(rem_to_reverse - deduct, 2)


def _build_defaulters_list(db: Session, society_upi_id: Optional[str] = None, setting: Optional[SystemSetting] = None) -> list:
    flats = db.query(Flat).order_by(Flat.flat_number.asc()).all()
    unpaid_bills = (
        db.query(MaintenanceBill)
        .filter(
            MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"]),
            (MaintenanceBill.total_payable - MaintenanceBill.amount_paid) > 0,
        )
        .order_by(MaintenanceBill.bill_month.asc())
        .all()
    )
    if _sync_overdue_late_fees(unpaid_bills, setting):
        db.commit()

    bills_by_flat = {}
    for bill in unpaid_bills:
        bills_by_flat.setdefault(bill.flat_id, []).append(bill)

    active_residents = db.query(Resident).filter(Resident.is_active == True).all()
    residents_by_flat = {}
    for resident in active_residents:
        residents_by_flat.setdefault(resident.flat_id, []).append(resident)

    defaulters = []
    for f in flats:
        flat_unpaid = bills_by_flat.get(f.id)
        if not flat_unpaid:
            continue

        total_due = sum(max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) for b in flat_unpaid)
        if total_due <= 0:
            continue
        late_fee_due = sum(
            max(
                0.0,
                float(b.late_fee or 0.0) - max(
                    0.0,
                    float(b.amount_paid or 0.0) - max(0.0, float(b.total_payable or 0.0) - float(b.late_fee or 0.0)),
                ),
            )
            for b in flat_unpaid
        )
        base_due = round(max(0.0, total_due - late_fee_due), 2)
        overdue_months_labels = ", ".join(
            b.bill_month.strftime("%b %Y") for b in flat_unpaid if b.bill_month
        )
        overdue_months_count = len(flat_unpaid)

        primary_resident = _pick_primary_resident(residents_by_flat.get(f.id, []))
        resident_name = primary_resident.full_name if primary_resident else "N/A"
        whatsapp_number = _normalize_whatsapp_number(primary_resident.whatsapp_number if primary_resident else "")

        wa_url = ""
        if whatsapp_number:
            upi_suffix = f" Society UPI ID: {society_upi_id}." if society_upi_id else ""
            msg = (
                f"Dear {resident_name}, this is a reminder regarding pending maintenance dues of "
                f"Rs. {total_due:,.2f} for Flat {f.flat_number} ({overdue_months_count} month(s) overdue). "
                f"Kindly clear the payment at the earliest.{upi_suffix}"
            )
            encoded_msg = urllib.parse.quote(msg)
            wa_url = f"https://wa.me/{whatsapp_number}?text={encoded_msg}"

        defaulters.append({
            "flat_id": f.id,
            "flat_number": f.flat_number,
            "resident_name": resident_name,
            "whatsapp_number": whatsapp_number,
            "total_due": float(total_due),
            "base_due": base_due,
            "late_fee_due": round(late_fee_due, 2),
            "overdue_months_labels": overdue_months_labels,
            "overdue_months_count": overdue_months_count,
            "last_reminded_at": f.last_reminded_at.isoformat() if f.last_reminded_at else None,
            "whatsapp_reminder_url": wa_url,
        })

    return defaulters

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
cors_origins_env = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173")
allowed_origins = [origin.strip() for origin in cors_origins_env.split(",") if origin.strip()]
allow_all_origins = "*" in allowed_origins

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"] if allow_all_origins else allowed_origins,
    allow_credentials=not allow_all_origins,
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
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=1)

class FlatUpdateRequest(BaseModel):
    occupancy_status: Literal["SELF_OCCUPIED", "RENTED", "VACANT"]
    owner_name: Optional[str] = None
    owner_whatsapp: Optional[str] = None
    owner_email: Optional[str] = None
    tenant_name: Optional[str] = None
    tenant_whatsapp: Optional[str] = None
    tenant_email: Optional[str] = None
    receive_whatsapp_bills: Optional[Literal["OWNER", "TENANT", "BOTH"]] = "OWNER"

class PaymentCreateRequest(BaseModel):
    flat_id: int = Field(..., gt=0)
    amount_received: float = Field(..., gt=0)
    payment_mode: Literal["CASH", "UPI", "CHEQUE"]
    payment_date: Optional[date] = None
    allow_advance: bool = False
    cheque_number: Optional[str] = None
    bank_name: Optional[str] = None
    transaction_ref: Optional[str] = None
    upi_reference: Optional[str] = None
    months_covered: Optional[str] = None
    is_full_year_advance: Optional[bool] = False

class ChequeStatusUpdateRequest(BaseModel):
    cheque_status: Literal["CLEARED", "BOUNCED"]

class VoidPaymentRequest(BaseModel):
    void_reason: str = Field(..., min_length=1)

class TransferCreateRequest(BaseModel):
    transfer_date: date
    transfer_type: Literal["CASH_TO_BANK", "BANK_TO_CASH"]
    amount: float = Field(..., gt=0)
    notes: Optional[str] = None

class SettingUpdateRequest(BaseModel):
    society_name: Optional[str] = None
    society_address: Optional[str] = None
    registration_no: Optional[str] = None
    receipt_theme_color: Optional[str] = None
    receipt_footer_note: Optional[str] = None
    society_upi_id: Optional[str] = None
    self_occupied_rate: Optional[float] = Field(default=None, ge=0)
    rented_rate: Optional[float] = Field(default=None, ge=0)
    late_fee_amount: Optional[float] = Field(default=None, ge=0)
    late_fee_enabled: Optional[bool] = None
    grace_period_days: Optional[int] = Field(default=None, ge=0, le=60)
    late_fee_frequency: Optional[Literal["ONCE_PER_BILL", "ONCE_PER_PAYMENT", "MONTHLY_RECURRING"]] = None
    due_day_of_month: Optional[int] = Field(default=None, ge=1, le=31)
    receipt_prefix: Optional[str] = None
    next_receipt_serial_no: Optional[int] = Field(default=None, ge=1)
    receipt_paper_size: Optional[Literal["A4", "A5"]] = None
    authorized_signatory_label: Optional[str] = None
    society_logo_data: Optional[str] = None
    signature_image_data: Optional[str] = None
    stamp_image_data: Optional[str] = None

class WaiveLateFeeRequest(BaseModel):
    reason: str = Field(..., min_length=1)

class AdjustLateFeeRequest(BaseModel):
    late_fee_amount: float = Field(..., ge=0)
    reason: str = Field(..., min_length=1)

class UserCreateRequest(BaseModel):
    username: str = Field(..., min_length=1)
    password: str = Field(..., min_length=4)
    role: Literal["SUPER_ADMIN", "COMMITTEE_MEMBER", "ACCOUNTANT", "RESIDENT"]
    flat_id: Optional[int] = None

class CategoryCreateRequest(BaseModel):
    name: str = Field(..., min_length=1)
    type: Literal["EXPENSE", "INCOME"]

class OtherIncomeCreateRequest(BaseModel):
    income_date: Optional[date] = None
    category: str = Field(..., min_length=1)
    received_from: str = Field(..., min_length=1)
    description: Optional[str] = None
    amount: float = Field(..., gt=0)
    payment_mode: Literal["CASH", "UPI", "CHEQUE"]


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
    _ensure_non_resident(current_user)
    today = date.today()

    # Total collection this month
    start_of_month = date(today.year, today.month, 1)
    month_payments = db.query(func.sum(Payment.amount_received)).filter(
        Payment.payment_date >= start_of_month,
        Payment.is_void == False,
        Payment.cheque_status != "BOUNCED"
    ).scalar() or 0.0

    # Total pending dues (computed in SQL across bills)
    pending_expr = case(
        (MaintenanceBill.total_payable > MaintenanceBill.amount_paid, MaintenanceBill.total_payable - MaintenanceBill.amount_paid),
        else_=0.0,
    )
    total_pending_dues = db.query(func.sum(pending_expr)).scalar() or 0.0

    # Defaulters count (flats with unpaid/partial balance > 0)
    defaulters_count = db.query(MaintenanceBill.flat_id).filter(
        MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"]),
        (MaintenanceBill.total_payable - MaintenanceBill.amount_paid) > 0
    ).distinct().count()

    # Live Cash and Bank Balances
    cash_in = db.query(func.sum(Payment.amount_received)).filter(
        Payment.payment_mode == "CASH",
        Payment.is_void == False
    ).scalar() or 0.0

    cash_other_income = db.query(func.sum(OtherIncome.amount)).filter(
        OtherIncome.payment_mode == "CASH"
    ).scalar() or 0.0

    cash_transfers_in = db.query(func.sum(CashBankTransfer.amount)).filter(
        or_(
            CashBankTransfer.transfer_type == "BANK_TO_CASH",
            and_(
                CashBankTransfer.transfer_type == "OPENING_BALANCE",
                CashBankTransfer.notes.ilike("%cash%"),
            ),
        )
    ).scalar() or 0.0

    cash_transfers_out = db.query(func.sum(CashBankTransfer.amount)).filter(
        CashBankTransfer.transfer_type == "CASH_TO_BANK"
    ).scalar() or 0.0

    cash_expenses = db.query(func.sum(Expense.amount)).filter(
        Expense.payment_mode == "CASH"
    ).scalar() or 0.0

    live_cash_in_hand = cash_in + cash_other_income + cash_transfers_in - cash_transfers_out - cash_expenses

    # Bank Received (+) — exclude PENDING and BOUNCED cheques from live bank balance
    bank_in = db.query(func.sum(Payment.amount_received)).filter(
        Payment.is_void == False,
        or_(
            Payment.payment_mode == "UPI",
            and_(Payment.payment_mode == "CHEQUE", Payment.cheque_status == "CLEARED"),
        ),
    ).scalar() or 0.0

    bank_other_income = db.query(func.sum(OtherIncome.amount)).filter(
        OtherIncome.payment_mode.in_(["UPI", "CHEQUE"])
    ).scalar() or 0.0

    bank_transfers_in = db.query(func.sum(CashBankTransfer.amount)).filter(
        or_(
            CashBankTransfer.transfer_type == "CASH_TO_BANK",
            and_(
                CashBankTransfer.transfer_type == "OPENING_BALANCE",
                CashBankTransfer.notes.ilike("%bank%"),
            ),
        )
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
    flats_query = db.query(Flat).order_by(Flat.flat_number.asc())
    if current_user.role == "RESIDENT":
        if not current_user.flat_id:
            return []
        flats_query = flats_query.filter(Flat.id == current_user.flat_id)
    flats = flats_query.all()
    if not flats:
        return []

    flat_ids = [f.id for f in flats]
    active_residents = (
        db.query(Resident)
        .filter(Resident.flat_id.in_(flat_ids), Resident.is_active == True)
        .all()
    )
    residents_by_flat = {}
    for r in active_residents:
        residents_by_flat.setdefault(r.flat_id, []).append(r)

    pending_expr = case(
        (MaintenanceBill.total_payable > MaintenanceBill.amount_paid, MaintenanceBill.total_payable - MaintenanceBill.amount_paid),
        else_=0.0,
    )
    dues_rows = (
        db.query(MaintenanceBill.flat_id, func.sum(pending_expr))
        .filter(MaintenanceBill.flat_id.in_(flat_ids))
        .group_by(MaintenanceBill.flat_id)
        .all()
    )
    dues_by_flat = {flat_id: float(total or 0.0) for flat_id, total in dues_rows}

    result = []
    for f in flats:
        flat_residents = residents_by_flat.get(f.id, [])
        owner = next((r for r in flat_residents if r.role == "OWNER"), None)
        tenant = next((r for r in flat_residents if r.role == "TENANT"), None)

        result.append({
            "id": f.id,
            "block": f.block,
            "flat_number": f.flat_number,
            "flat_type": f.flat_type,
            "occupancy_status": f.occupancy_status,
            "advance_credit_balance": f.advance_credit_balance,
            "last_reminded_at": f.last_reminded_at.isoformat() if f.last_reminded_at else None,
            "pending_dues": dues_by_flat.get(f.id, 0.0),
            "owner": {
                "id": owner.id,
                "name": owner.full_name,
                "whatsapp": _normalize_whatsapp_number(owner.whatsapp_number),
                "email": owner.email,
                "receive_whatsapp_bills": owner.receive_whatsapp_bills
            } if owner else None,
            "tenant": {
                "id": tenant.id,
                "name": tenant.full_name,
                "whatsapp": _normalize_whatsapp_number(tenant.whatsapp_number),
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
    owner_whatsapp = _normalize_whatsapp_number(req.owner_whatsapp) or None
    tenant_whatsapp = _normalize_whatsapp_number(req.tenant_whatsapp) or None

    # Owner update/creation
    if req.owner_name:
        owner = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.role == "OWNER").first()
        recv_wa_owner = req.receive_whatsapp_bills in ["OWNER", "BOTH"]
        if owner:
            owner.full_name = req.owner_name.strip()
            owner.whatsapp_number = owner_whatsapp
            owner.email = req.owner_email
            owner.receive_whatsapp_bills = recv_wa_owner
            owner.is_active = True
        else:
            owner = Resident(
                flat_id=flat.id,
                full_name=req.owner_name.strip(),
                role="OWNER",
                whatsapp_number=owner_whatsapp,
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
            tenant.full_name = req.tenant_name.strip()
            tenant.whatsapp_number = tenant_whatsapp
            tenant.email = req.tenant_email
            tenant.receive_whatsapp_bills = recv_wa_tenant
            tenant.is_active = True
        else:
            tenant = Resident(
                flat_id=flat.id,
                full_name=req.tenant_name.strip(),
                role="TENANT",
                whatsapp_number=tenant_whatsapp,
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


@app.post("/api/flats/{flat_id}/mark-reminded")
def mark_flat_reminded(
    flat_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    flat = db.query(Flat).filter(Flat.id == flat_id).first()
    if not flat:
        raise HTTPException(status_code=404, detail="Flat not found")

    now = datetime.utcnow()
    flat.last_reminded_at = now
    db.commit()

    log_audit(
        db=db,
        table_name="flats",
        record_id=flat.id,
        action="MARK_REMINDED",
        new_values={"last_reminded_at": now.isoformat()},
        user_id=current_user.username,
        description=f"{current_user.username} sent a WhatsApp maintenance reminder for Flat {flat.flat_number}",
    )
    return {
        "message": "Reminder timestamp updated",
        "flat_id": flat.id,
        "last_reminded_at": now.isoformat(),
    }


@app.get("/api/flats/{flat_id}/statement-pdf")
def export_flat_statement_pdf(
    flat_id: int,
    financial_year: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_flat_access(current_user, flat_id)
    flat = db.query(Flat).filter(Flat.id == flat_id).first()
    if not flat:
        raise HTTPException(status_code=404, detail="Flat not found")

    today = date.today()
    default_start_year = today.year if today.month >= 4 else today.year - 1
    if financial_year:
        match = re.fullmatch(r"(\d{4})(?:-\d{2,4})?", financial_year.strip())
        if not match:
            raise HTTPException(status_code=400, detail="financial_year must be in format YYYY-YY (e.g. 2026-27).")
        start_year = int(match.group(1))
    else:
        start_year = default_start_year

    fy_label = f"{start_year}-{str((start_year + 1) % 100).zfill(2)}"
    fy_start = date(start_year, 4, 1)
    fy_end = date(start_year + 1, 3, 31)

    setting = db.query(SystemSetting).first()
    residents = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.is_active == True).all()
    owner = next((r for r in residents if r.role == "OWNER"), None)
    tenant = next((r for r in residents if r.role == "TENANT"), None)

    all_bills = (
        db.query(MaintenanceBill)
        .filter(MaintenanceBill.flat_id == flat.id)
        .order_by(MaintenanceBill.bill_month.asc())
        .all()
    )
    all_payments = (
        db.query(Payment)
        .filter(Payment.flat_id == flat.id)
        .order_by(Payment.payment_date.desc(), Payment.id.desc())
        .all()
    )
    valid_payments = [p for p in all_payments if not p.is_void and p.cheque_status != "BOUNCED"]

    self_rate = float(setting.self_occupied_rate) if setting and setting.self_occupied_rate else 500.0
    rented_rate = float(setting.rented_rate) if setting and setting.rented_rate else 800.0
    monthly_rate = rented_rate if flat.occupancy_status == "RENTED" else self_rate
    adv_balance = round(float(flat.advance_credit_balance or 0.0), 2)
    adv_months_count = int(adv_balance // monthly_rate) if monthly_rate > 0 and adv_balance > 0 else 0
    latest_adv_pay = next(
        (p for p in valid_payments if float(p.advance_remaining or 0.0) > 0.001),
        next(
            (
                p for p in valid_payments
                if (isinstance(p.allocations, dict) and float(p.allocations.get("advance_added") or 0.0) > 0)
                or "advance" in str(p.months_covered or "").lower()
            ),
            valid_payments[0] if (adv_balance > 0 and valid_payments) else None,
        ),
    )
    adv_paid_date = str(latest_adv_pay.payment_date) if latest_adv_pay else None
    adv_receipt_no = latest_adv_pay.receipt_number if latest_adv_pay else None
    current_month_date = today.replace(day=1)

    paid_bill_months = [b.bill_month for b in all_bills if b.status == "PAID"]
    if paid_bill_months:
        anchor_month = max(paid_bill_months)
    elif latest_adv_pay and latest_adv_pay.payment_date:
        anchor_month = latest_adv_pay.payment_date.replace(day=1)
    else:
        anchor_month = current_month_date

    unpaid_bill_months = {
        (b.bill_month.year, b.bill_month.month)
        for b in all_bills
        if max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) > 0.001
    }
    advance_covered_months = {}
    if adv_months_count > 0:
        assigned = 0
        offset = 1
        while assigned < adv_months_count and offset <= 120:
            cand = _add_months(anchor_month, offset)
            offset += 1
            if (cand.year, cand.month) in unpaid_bill_months:
                continue
            advance_covered_months[(cand.year, cand.month)] = {
                "status": "PAID" if cand <= current_month_date else "ADVANCE_PAID",
                "paid_date": adv_paid_date,
                "receipt_number": adv_receipt_no,
            }
            assigned += 1

    opening_balance = sum(
        max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0))
        for b in all_bills
        if b.bill_month < fy_start
    )

    bills_by_month = {
        (b.bill_month.year, b.bill_month.month): b
        for b in all_bills
        if fy_start <= b.bill_month <= fy_end
    }
    monthly_rows = []
    total_billed_fy = 0.0
    total_paid_bills_fy = 0.0
    for offset in range(12):
        month_num = ((3 + offset) % 12) + 1
        year_num = start_year if month_num >= 4 else start_year + 1
        month_date = date(year_num, month_num, 1)
        bill = bills_by_month.get((year_num, month_num))
        adv_cov = advance_covered_months.get((year_num, month_num))
        if bill:
            total_billed_fy += float(bill.total_payable or 0.0)
            total_paid_bills_fy += float(bill.amount_paid or 0.0)
            monthly_rows.append({
                "month_label": month_date.strftime("%b %Y"),
                "base_amount": float(bill.base_amount or 0.0),
                "late_fee": float(bill.late_fee or 0.0),
                "total_payable": float(bill.total_payable or 0.0),
                "amount_paid": float(bill.amount_paid or 0.0),
                "status": bill.status,
                "paid_date": str(bill.paid_date) if bill.paid_date else None,
                "receipt_number": bill.receipt_number,
            })
        elif adv_cov:
            monthly_rows.append({
                "month_label": month_date.strftime("%b %Y"),
                "base_amount": monthly_rate,
                "late_fee": 0.0,
                "total_payable": monthly_rate,
                "amount_paid": monthly_rate,
                "status": adv_cov["status"],
                "paid_date": adv_cov["paid_date"],
                "receipt_number": adv_cov["receipt_number"],
            })
        else:
            monthly_rows.append({
                "month_label": month_date.strftime("%b %Y"),
                "base_amount": 0.0,
                "late_fee": 0.0,
                "total_payable": 0.0,
                "amount_paid": 0.0,
                "status": "UPCOMING" if month_date > current_month_date else "NO BILL",
                "paid_date": None,
                "receipt_number": None,
            })

    fy_payments = (
        db.query(Payment)
        .filter(
            Payment.flat_id == flat.id,
            Payment.payment_date >= fy_start,
            Payment.payment_date <= fy_end,
        )
        .order_by(Payment.payment_date.asc(), Payment.id.asc())
        .all()
    )
    total_paid_fy = sum(
        float(p.amount_received or 0.0)
        for p in fy_payments
        if not p.is_void and p.cheque_status != "BOUNCED"
    )
    closing_pending_due = sum(
        max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0))
        for b in all_bills
    )

    serialized_fy_payments = []
    for p in fy_payments:
        cov = _compute_dynamic_receipt_coverage(db, p, flat, setting, flat_bills=all_bills, as_of_date=today)
        serialized_fy_payments.append({
            "receipt_number": p.receipt_number,
            "payment_date": str(p.payment_date),
            "payment_mode": p.payment_mode,
            "reference_no": p.upi_reference or p.transaction_ref or p.cheque_number,
            "amount_received": float(p.amount_received or 0.0),
            "is_void": p.is_void,
            "cheque_status": p.cheque_status,
            "settlement_status": cov["dynamic_settlement_status"],
            "advance_remaining": cov["dynamic_advance_remaining"],
            "coverage_summary": cov["coverage_summary"],
        })

    pdf_path = generate_flat_statement_pdf({
        "society_name": setting.society_name if setting and setting.society_name else "Rudraksh Society",
        "society_address": setting.society_address if setting and setting.society_address else "Ambawadi, Ahmedabad",
        "registration_no": setting.registration_no if setting and setting.registration_no else "REG/2026/001",
        "society_upi_id": setting.society_upi_id if setting else "",
        "receipt_theme_color": setting.receipt_theme_color if setting and setting.receipt_theme_color else "#02AFF8",
        "authorized_signatory_label": setting.authorized_signatory_label if setting and setting.authorized_signatory_label else "Authorized Signatory",
        "society_logo_data": setting.society_logo_data if setting else None,
        "signature_image_data": setting.signature_image_data if setting else None,
        "stamp_image_data": setting.stamp_image_data if setting else None,
        "financial_year": fy_label,
        "flat_number": flat.flat_number,
        "occupancy_status": flat.occupancy_status,
        "owner_name": owner.full_name if owner else "N/A",
        "tenant_name": tenant.full_name if tenant else None,
        "opening_balance": float(opening_balance),
        "monthly_rows": monthly_rows,
        "payments": serialized_fy_payments,
        "total_billed_fy": float(total_billed_fy),
        "total_paid_fy": float(total_paid_fy or total_paid_bills_fy),
        "closing_pending_due": float(closing_pending_due),
        "closing_advance_credit": float(flat.advance_credit_balance or 0.0),
    })
    safe_flat = flat.flat_number.replace("/", "_").replace("\\", "_")
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"Flat_{safe_flat}_Statement_FY_{fy_label}.pdf",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
        },
    )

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
                resident.whatsapp_number = _normalize_whatsapp_number(resident_phone) or resident_phone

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
                month_due_day = min(due_day, calendar.monthrange(month_date.year, month_date.month)[1])
                bill = MaintenanceBill(
                    flat_id=flat.id,
                    bill_month=month_date,
                    base_amount=bill_amount,
                    arrears_amount=0.0,
                    late_fee=0.0,
                    total_payable=bill_amount,
                    amount_paid=bill_amount if is_paid else 0.0,
                    due_date=date(month_date.year, month_date.month, month_due_day),
                    status="PAID" if is_paid else "UNPAID",
                    paid_date=month_date if is_paid else None,
                )
                db.add(bill)
                db.flush()

                if is_paid:
                    setting, receipt_number = _allocate_next_receipt_number(db)
                    expected_pdf_path = _get_receipt_pdf_path(receipt_number)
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
                        allocations={
                            "bills": [{
                                "bill_id": bill.id,
                                "amount": round(bill_amount, 2),
                                "prev_status": "UNPAID",
                                "prev_paid_date": None,
                                "prev_receipt_number": None,
                            }],
                            "advance_added": 0.0,
                        },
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
                        opening_due_day = min(due_day, calendar.monthrange(current_month.year, current_month.month)[1])
                        opening_bill = MaintenanceBill(
                            flat_id=flat.id,
                            bill_month=current_month,
                            base_amount=0.0,
                            arrears_amount=pending_due,
                            late_fee=0.0,
                            total_payable=pending_due,
                            amount_paid=0.0,
                            due_date=date(current_month.year, current_month.month, opening_due_day),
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
def _parse_bill_month_arg(bill_month: Optional[str], bill_date: Optional[date]) -> date:
    if bill_month:
        m = re.fullmatch(r"(\d{4})-(\d{2})", bill_month.strip())
        if not m:
            raise HTTPException(status_code=400, detail="bill_month must be in YYYY-MM format (e.g. 2026-12).")
        year_val, month_val = int(m.group(1)), int(m.group(2))
        if not (1 <= month_val <= 12):
            raise HTTPException(status_code=400, detail="bill_month month must be between 01 and 12.")
        return date(year_val, month_val, 1)
    if bill_date:
        return date(bill_date.year, bill_date.month, 1)
    today = date.today()
    return date(today.year, today.month, 1)


@app.get("/api/bills/status")
def get_monthly_bill_status(
    bill_month: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_non_resident(current_user)
    target_month = _parse_bill_month_arg(bill_month, None)
    total_flats = db.query(Flat.id).count()
    billed_flats = (
        db.query(MaintenanceBill.flat_id)
        .filter(
            MaintenanceBill.bill_month == target_month,
            MaintenanceBill.status != "OPENING_BALANCE",
        )
        .distinct()
        .count()
    )
    return {
        "bill_month": target_month.strftime("%Y-%m"),
        "month_label": target_month.strftime("%B %Y"),
        "total_flats": total_flats,
        "billed_flats": billed_flats,
        "unbilled_flats": max(0, total_flats - billed_flats),
    }


@app.post("/api/bills/generate")
def generate_monthly_bills(
    bill_date: Optional[date] = None,
    bill_month: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    setting = db.query(SystemSetting).first()
    self_rate = setting.self_occupied_rate if setting else 500.0
    rented_rate = setting.rented_rate if setting else 800.0
    raw_due_day = int(setting.due_day_of_month) if setting and setting.due_day_of_month else 10

    today = date.today()
    bill_month_date = _parse_bill_month_arg(bill_month, bill_date)
    max_day_in_month = calendar.monthrange(bill_month_date.year, bill_month_date.month)[1]
    due_day = min(max(raw_due_day, 1), max_day_in_month)
    due_date = date(bill_month_date.year, bill_month_date.month, due_day)

    # 1. Sync late fees on overdue unpaid/partial bills against current date respecting grace period & waivers
    overdue_candidates = db.query(MaintenanceBill).filter(
        MaintenanceBill.status.in_(["UNPAID", "PARTIAL"])
    ).all()
    late_fees_synced = _sync_overdue_late_fees(overdue_candidates, setting, ref_date=today)

    # 2. Generate new monthly bills for any flat not yet billed (ignore OPENING_BALANCE placeholders)
    flats = db.query(Flat).all()
    existing_month_flat_ids = {
        row[0]
        for row in db.query(MaintenanceBill.flat_id)
        .filter(
            MaintenanceBill.bill_month == bill_month_date,
            MaintenanceBill.status != "OPENING_BALANCE",
        )
        .all()
    }
    past_unpaid_bills = (
        db.query(MaintenanceBill)
        .filter(MaintenanceBill.status.in_(["UNPAID", "PARTIAL", "OPENING_BALANCE"]))
        .all()
    )
    arrears_by_flat = {}
    for pb in past_unpaid_bills:
        arrears_by_flat[pb.flat_id] = arrears_by_flat.get(pb.flat_id, 0.0) + max(
            0.0, float(pb.total_payable or 0.0) - float(pb.amount_paid or 0.0)
        )

    created_count = 0
    skipped_count = 0
    auto_settled_count = 0
    for f in flats:
        if f.id in existing_month_flat_ids:
            skipped_count += 1
            continue

        base_amt = float(rented_rate if f.occupancy_status == "RENTED" else self_rate)
        arrears = round(arrears_by_flat.get(f.id, 0.0), 2)

        # Store only current month's charge in total_payable so aggregating bills never double-counts arrears
        total_payable = base_amt
        amount_paid = 0.0
        status_val = "UNPAID"
        paid_date_val = None

        # Auto-adjust advance credit balance
        consumed_from_advance = 0.0
        if float(f.advance_credit_balance or 0.0) > 0:
            if f.advance_credit_balance >= total_payable:
                f.advance_credit_balance = round(f.advance_credit_balance - total_payable, 2)
                amount_paid = total_payable
                consumed_from_advance = total_payable
                status_val = "PAID"
                paid_date_val = today
            else:
                amount_paid = round(f.advance_credit_balance, 2)
                consumed_from_advance = amount_paid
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
            status=status_val,
            paid_date=paid_date_val,
        )
        db.add(bill)
        if consumed_from_advance > 0.001:
            if status_val == "PAID":
                auto_settled_count += 1
            db.flush()
            rem_to_link = round(consumed_from_advance, 2)
            open_adv_payments = (
                db.query(Payment)
                .filter(
                    Payment.flat_id == f.id,
                    Payment.is_void == False,
                    Payment.cheque_status != "BOUNCED",
                    Payment.advance_remaining > 0.001,
                )
                .order_by(Payment.payment_date.asc(), Payment.id.asc())
                .all()
            )
            for pay in open_adv_payments:
                if rem_to_link <= 0.001:
                    break
                take = round(min(rem_to_link, float(pay.advance_remaining or 0.0)), 2)
                if take <= 0:
                    continue
                pay.advance_remaining = round(max(0.0, float(pay.advance_remaining or 0.0) - take), 2)
                alloc = dict(pay.allocations) if isinstance(pay.allocations, dict) else {
                    "bills": [],
                    "advance_added": float(pay.amount_received or 0.0),
                }
                adjusted_list = list(alloc.get("adjusted_bills") or [])
                adjusted_list.append({
                    "bill_id": bill.id,
                    "month_label": bill_month_date.strftime("%b %Y"),
                    "amount": take,
                    "adjusted_date": str(today),
                })
                alloc["adjusted_bills"] = adjusted_list
                pay.allocations = alloc
                flag_modified(pay, "allocations")
                pay.settlement_status = "ADVANCE" if pay.advance_remaining > 0.001 else "PAID"
                if not bill.receipt_number:
                    bill.receipt_number = pay.receipt_number
                rem_to_link = round(rem_to_link - take, 2)
                cached_pdf = _get_receipt_pdf_path(pay.receipt_number)
                if os.path.exists(cached_pdf):
                    try:
                        os.remove(cached_pdf)
                    except OSError:
                        pass
        created_count += 1

    db.commit()
    month_label = bill_month_date.strftime("%B %Y")
    log_audit(
        db,
        "maintenance_bills",
        0,
        "GENERATE_BILLS",
        None,
        {
            "month": str(bill_month_date),
            "created": created_count,
            "skipped": skipped_count,
            "auto_settled_advance": auto_settled_count,
            "late_fees_synced": late_fees_synced,
        },
        current_user.username,
    )
    if created_count == 0 and late_fees_synced == 0:
        msg = f"All {skipped_count} flats already have bills for {month_label} (0 new bills created)."
    elif created_count == 0:
        msg = f"All {skipped_count} flats already have bills for {month_label}; updated late fees on {late_fees_synced} overdue bill(s)."
    else:
        msg = (
            f"Generated {created_count} bills for {month_label} "
            f"({auto_settled_count} auto-paid from advance, {skipped_count} already billed)."
        )
    return {
        "message": msg,
        "bill_month": bill_month_date.strftime("%Y-%m"),
        "created_count": created_count,
        "skipped_count": skipped_count,
        "auto_settled_count": auto_settled_count,
        "late_fees_synced": late_fees_synced,
    }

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
    amt_received = round(float(req.amount_received), 2)

    all_bills = db.query(MaintenanceBill).filter(
        MaintenanceBill.flat_id == flat.id
    ).order_by(MaintenanceBill.bill_month.asc()).all()

    setting_for_fee = db.query(SystemSetting).first()
    _sync_overdue_late_fees(all_bills, setting_for_fee, ref_date=pay_date)

    total_unpaid_dues = sum(
        max(0.0, float(bill.total_payable or 0.0) - float(bill.amount_paid or 0.0))
        for bill in all_bills
    )
    if total_unpaid_dues <= 0.001 and not req.allow_advance:
        raise HTTPException(
            status_code=400,
            detail='Maintenance for all generated months is already PAID. Tick "Collect as Advance Payment" if paying for upcoming months.'
        )

    setting, receipt_number = _allocate_next_receipt_number(db)

    # Get Resident Info for Receipt & WhatsApp
    residents = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.is_active == True).all()
    active_resident = _pick_primary_resident(residents)
    res_name = active_resident.full_name if active_resident else "N/A"
    wa_num = _normalize_whatsapp_number(active_resident.whatsapp_number if active_resident else "")

    # Apply payment to unpaid/partial maintenance bills in FIFO order (oldest first)
    unpaid_bills = [
        bill for bill in all_bills
        if max(0.0, float(bill.total_payable or 0.0) - float(bill.amount_paid or 0.0)) > 0.001
    ]

    rem_amount = amt_received
    month_allocations = []
    allocations_record = {"bills": [], "advance_added": 0.0, "base_total": 0.0, "late_fee_total": 0.0}

    for b in unpaid_bills:
        prior_paid = float(b.amount_paid or 0.0)
        due = round(float(b.total_payable or 0.0) - prior_paid, 2)
        month_label = b.bill_month.strftime("%b %Y")
        prev_status = b.status
        prev_paid_date = b.paid_date.isoformat() if b.paid_date else None
        prev_receipt_number = b.receipt_number

        base_part_total = max(0.0, round(float(b.total_payable or 0.0) - float(b.late_fee or 0.0), 2))
        base_paid_before = min(prior_paid, base_part_total)
        base_due_remaining = round(max(0.0, base_part_total - base_paid_before), 2)

        if rem_amount >= due:
            applied = due
            base_applied = min(applied, base_due_remaining)
            late_fee_applied = round(max(0.0, applied - base_applied), 2)
            b.amount_paid = round(prior_paid + applied, 2)
            rem_amount = round(rem_amount - applied, 2)
            b.status = "PAID"
            b.paid_date = pay_date
            b.receipt_number = receipt_number
            month_allocations.append(f"{month_label} (Paid)")
            allocations_record["base_total"] = round(allocations_record["base_total"] + base_applied, 2)
            allocations_record["late_fee_total"] = round(allocations_record["late_fee_total"] + late_fee_applied, 2)
            allocations_record["bills"].append({
                "bill_id": b.id,
                "month_label": month_label,
                "amount": applied,
                "base_applied": base_applied,
                "late_fee_applied": late_fee_applied,
                "late_fee_waived": bool(b.late_fee_waived),
                "prev_status": prev_status,
                "prev_paid_date": prev_paid_date,
                "prev_receipt_number": prev_receipt_number,
            })
        elif rem_amount > 0:
            applied = rem_amount
            base_applied = min(applied, base_due_remaining)
            late_fee_applied = round(max(0.0, applied - base_applied), 2)
            b.amount_paid = round(prior_paid + applied, 2)
            rem_amount = 0.0
            b.status = "PARTIAL"
            b.receipt_number = receipt_number
            month_allocations.append(f"{month_label} (Partial)")
            allocations_record["base_total"] = round(allocations_record["base_total"] + base_applied, 2)
            allocations_record["late_fee_total"] = round(allocations_record["late_fee_total"] + late_fee_applied, 2)
            allocations_record["bills"].append({
                "bill_id": b.id,
                "month_label": month_label,
                "amount": applied,
                "base_applied": base_applied,
                "late_fee_applied": late_fee_applied,
                "late_fee_waived": bool(b.late_fee_waived),
                "prev_status": prev_status,
                "prev_paid_date": prev_paid_date,
                "prev_receipt_number": prev_receipt_number,
            })
            break

    # Overflow goes to advance credit balance
    adv_added = round(rem_amount, 2) if rem_amount > 0 else 0.0
    if adv_added > 0:
        flat.advance_credit_balance = round(float(flat.advance_credit_balance or 0.0) + adv_added, 2)
        allocations_record["advance_added"] = adv_added

    # Calculate remaining due for flat
    remaining_due = sum(max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) for b in all_bills)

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
        settlement_status="ADVANCE" if adv_added > 0.001 else "PAID",
        advance_remaining=adv_added if adv_added > 0.001 else 0.0,
        is_void=False,
        allocations=allocations_record,
        created_by=current_user.username
    )
    db.add(payment)
    db.commit()

    # Generate PDF Receipt using dynamic settings
    _generate_payment_receipt_pdf(db, payment, force_regenerate=True)
    receipt_url = build_receipt_url(payment.id)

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

    payment_coverage = _compute_dynamic_receipt_coverage(db, payment, flat, setting)
    return {
        "message": "Payment recorded successfully",
        "payment_id": payment.id,
        "receipt_number": receipt_number,
        "receipt_url": receipt_url,
        "pdf_url": receipt_url,
        "whatsapp_url": whatsapp_url,
        "settlement_status": payment_coverage["dynamic_settlement_status"],
        "advance_remaining": payment_coverage["dynamic_advance_remaining"],
        "advance_balance": float(flat.advance_credit_balance or 0.0),
        "months_covered": payment_coverage["months_covered_display"],
        "line_items": payment_coverage["line_items"],
        "coverage_summary": payment_coverage["coverage_summary"],
        "allocations": payment.allocations,
    }


@app.get("/api/payments/{payment_id}/receipt-pdf")
def get_payment_receipt_pdf(
    payment_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    payment = db.query(Payment).filter(Payment.id == payment_id).first()
    if not payment:
        raise HTTPException(status_code=404, detail="Payment receipt not found")
    _ensure_flat_access(current_user, payment.flat_id)

    # Dynamically recalculate advance-carrying receipts so re-downloads in future months reflect transitions
    has_advance_component = (
        (payment.settlement_status == "ADVANCE")
        or (float(payment.advance_remaining or 0.0) > 0.001)
        or ("advance" in str(payment.months_covered or "").lower())
        or (isinstance(payment.allocations, dict) and float(payment.allocations.get("advance_added") or 0.0) > 0.001)
    )
    pdf_path = _generate_payment_receipt_pdf(db, payment, force_regenerate=has_advance_component)
    safe_receipt_number = payment.receipt_number.replace("/", "_").replace("\\", "_")
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"{safe_receipt_number}.pdf",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
        },
    )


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
    if payment.payment_mode != "CHEQUE":
        raise HTTPException(status_code=400, detail="Cheque status can only be updated for CHEQUE payments")
    if payment.is_void:
        raise HTTPException(status_code=400, detail="Cannot update cheque status for a voided receipt")

    old_status = payment.cheque_status
    if old_status == req.cheque_status:
        return {"message": f"Cheque status is already {req.cheque_status}"}
    if old_status == "BOUNCED" and req.cheque_status == "CLEARED":
        raise HTTPException(
            status_code=400,
            detail="A bounced cheque cannot be marked cleared; please record a new payment."
        )

    if req.cheque_status == "BOUNCED":
        _reverse_payment_allocations(db, payment)

    payment.cheque_status = req.cheque_status
    db.commit()
    _generate_payment_receipt_pdf(db, payment, force_regenerate=True)

    flat = db.query(Flat).filter(Flat.id == payment.flat_id).first()
    flat_label = flat.flat_number if flat else str(payment.flat_id)
    log_audit(
        db=db,
        table_name="payments",
        record_id=payment.id,
        action="UPDATE_CHEQUE_STATUS",
        old_values={"cheque_status": old_status},
        new_values={"cheque_status": req.cheque_status},
        user_id=current_user.username,
        description=f"{current_user.username} marked cheque Receipt {payment.receipt_number} (Flat {flat_label}) as {req.cheque_status}",
    )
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

    reason = req.void_reason.strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Void reason cannot be empty")

    # Avoid double-reversing if this was already a bounced cheque
    if payment.cheque_status != "BOUNCED":
        _reverse_payment_allocations(db, payment)

    payment.is_void = True
    payment.void_reason = reason
    db.commit()
    _generate_payment_receipt_pdf(db, payment, force_regenerate=True)

    flat = db.query(Flat).filter(Flat.id == payment.flat_id).first()
    flat_label = flat.flat_number if flat else str(payment.flat_id)
    log_audit(
        db=db,
        table_name="payments",
        record_id=payment.id,
        action="VOID_PAYMENT",
        old_values={"is_void": False},
        new_values={"is_void": True, "reason": reason},
        user_id=current_user.username,
        description=f"{current_user.username} voided Receipt {payment.receipt_number} (Flat {flat_label}, ₹{float(payment.amount_received or 0.0):,.2f}) — Reason: {reason}",
    )
    return {"message": "Payment receipt voided successfully"}

# -----------------------------------------------------------------------------
# Expenses & Transfers Endpoints
# -----------------------------------------------------------------------------
@app.get("/api/expenses")
def get_expenses(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_non_resident(current_user)
    return db.query(Expense).order_by(Expense.expense_date.desc(), Expense.id.desc()).all()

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
    clean_voucher = voucher_number.strip()
    if not clean_voucher:
        raise HTTPException(status_code=400, detail="Voucher number is required.")
    if amount <= 0 or not math.isfinite(amount):
        raise HTTPException(status_code=400, detail="Expense amount must be greater than zero.")
    mode_upper = payment_mode.strip().upper()
    if mode_upper not in {"CASH", "UPI", "CHEQUE"}:
        raise HTTPException(status_code=400, detail="Payment mode must be CASH, UPI, or CHEQUE.")
    if db.query(Expense.id).filter(Expense.voucher_number == clean_voucher).first():
        raise HTTPException(status_code=400, detail="Voucher number already exists.")

    attachment_path = None
    if file and file.filename:
        file_ext = os.path.splitext(file.filename)[1].lower()
        allowed_exts = {".jpg", ".jpeg", ".png", ".webp", ".pdf"}
        if file_ext not in allowed_exts:
            raise HTTPException(status_code=400, detail="Bill attachment must be an image (.jpg, .png, .webp) or .pdf file.")
        file_bytes = file.file.read()
        if len(file_bytes) > 10 * 1024 * 1024:
            raise HTTPException(status_code=400, detail="Bill attachment must be 10 MB or smaller.")
        safe_vouch = clean_voucher.replace("/", "_").replace("\\", "_")
        filename = f"{safe_vouch}{file_ext}"
        filepath = os.path.join(STORAGE_DIR, "expenses", filename)
        with open(filepath, "wb") as f:
            f.write(file_bytes)
        attachment_path = f"/storage/expenses/{filename}"

    expense = Expense(
        voucher_number=clean_voucher,
        expense_date=expense_date,
        category=category.strip(),
        vendor_name=vendor_name.strip() if vendor_name else None,
        description=description.strip() if description else None,
        amount=round(float(amount), 2),
        payment_mode=mode_upper,
        reference_no=reference_no.strip() if reference_no else None,
        attachment_path=attachment_path,
        financial_year=financial_year or "2026-27",
        created_by=current_user.username
    )
    db.add(expense)
    db.commit()

    log_audit(
        db=db,
        table_name="expenses",
        record_id=expense.id,
        action="CREATE_EXPENSE",
        old_values=None,
        new_values={"voucher_number": clean_voucher, "amount": expense.amount},
        user_id=current_user.username,
        description=f"{current_user.username} recorded expense ₹{expense.amount:,.2f} ({mode_upper}) for {expense.category} (Voucher {clean_voucher})",
    )
    return {"message": "Expense recorded successfully", "id": expense.id}


@app.get("/api/expenses/{expense_id}/voucher-pdf")
def get_expense_voucher_pdf(
    expense_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_non_resident(current_user)
    expense = db.query(Expense).filter(Expense.id == expense_id).first()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")

    setting = db.query(SystemSetting).first()
    pdf_path = generate_expense_voucher_pdf({
        "society_name": setting.society_name if setting and setting.society_name else "Rudraksh Society",
        "society_address": setting.society_address if setting and setting.society_address else "Ambawadi, Ahmedabad",
        "registration_no": setting.registration_no if setting and setting.registration_no else "REG/2026/001",
        "receipt_theme_color": setting.receipt_theme_color if setting and setting.receipt_theme_color else "#02AFF8",
        "voucher_number": expense.voucher_number,
        "expense_date": str(expense.expense_date),
        "category": expense.category,
        "vendor_name": expense.vendor_name,
        "description": expense.description,
        "amount": float(expense.amount or 0.0),
        "payment_mode": expense.payment_mode,
        "reference_no": expense.reference_no,
        "financial_year": expense.financial_year,
        "created_by": expense.created_by,
    })
    safe_voucher = expense.voucher_number.replace("/", "_").replace("\\", "_")
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename=f"Voucher_{safe_voucher}.pdf",
    )


@app.get("/api/expenses/{expense_id}/bill")
def get_expense_bill_attachment(
    expense_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_non_resident(current_user)
    expense = db.query(Expense).filter(Expense.id == expense_id).first()
    if not expense:
        raise HTTPException(status_code=404, detail="Expense not found")
    if not expense.attachment_path:
        raise HTTPException(status_code=404, detail="No bill attachment uploaded for this expense")

    expenses_dir = os.path.abspath(os.path.join(STORAGE_DIR, "expenses"))
    filename = os.path.basename(expense.attachment_path)
    file_path = os.path.abspath(os.path.join(expenses_dir, filename))
    if not file_path.startswith(expenses_dir + os.sep) or not os.path.isfile(file_path):
        raise HTTPException(status_code=404, detail="Uploaded bill file not found on server storage")

    media_type, _ = mimetypes.guess_type(file_path)
    return FileResponse(
        file_path,
        media_type=media_type or "application/octet-stream",
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )

@app.get("/api/transfers")
def get_transfers(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_non_resident(current_user)
    transfers = (
        db.query(CashBankTransfer)
        .order_by(CashBankTransfer.transfer_date.desc(), CashBankTransfer.id.desc())
        .all()
    )
    return [
        {
            "id": tr.id,
            "transfer_date": str(tr.transfer_date),
            "transfer_type": tr.transfer_type,
            "amount": float(tr.amount or 0.0),
            "notes": tr.notes,
            "created_by": tr.created_by,
        }
        for tr in transfers
    ]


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
        # Preload core datasets without N+1 queries
        all_payments = db.query(Payment).order_by(Payment.payment_date.asc(), Payment.id.asc()).all()
        valid_payments = [p for p in all_payments if not p.is_void and p.cheque_status != "BOUNCED"]
        cleared_payments = [
            p for p in valid_payments
            if p.payment_mode != "CHEQUE" or p.cheque_status == "CLEARED"
        ]
        pending_cheques = [
            p for p in valid_payments
            if p.payment_mode == "CHEQUE" and p.cheque_status == "PENDING"
        ]
        other_incomes = db.query(OtherIncome).order_by(OtherIncome.income_date.asc(), OtherIncome.id.asc()).all()
        expenses = db.query(Expense).order_by(Expense.expense_date.asc(), Expense.id.asc()).all()
        transfers = db.query(CashBankTransfer).order_by(CashBankTransfer.transfer_date.asc(), CashBankTransfer.id.asc()).all()
        flats = db.query(Flat).order_by(Flat.flat_number.asc()).all()
        flats_by_id = {f.id: f for f in flats}

        active_owners = db.query(Resident).filter(Resident.role == "OWNER", Resident.is_active == True).all()
        owner_by_flat = {r.flat_id: r.full_name for r in active_owners}

        # 1. Income & Expense Summary
        maint_realized = sum(float(p.amount_received or 0.0) for p in cleared_payments)
        maint_pending_cheques = sum(float(p.amount_received or 0.0) for p in pending_cheques)
        total_other_income = sum(float(o.amount or 0.0) for o in other_incomes)
        total_income = maint_realized + total_other_income
        total_expense = sum(float(e.amount or 0.0) for e in expenses)
        net_surplus = total_income - total_expense

        summary_df = pd.DataFrame([
            {"Metric": "Maintenance Income Realized (Cash / UPI / Cleared Cheques)", "Amount (Rs.)": maint_realized},
            {"Metric": "Other Income / Profit (Scrap, Hall Booking, Donations, etc.)", "Amount (Rs.)": total_other_income},
            {"Metric": "Total Gross Realized Income", "Amount (Rs.)": total_income},
            {"Metric": "Total Society Expenses Incurred", "Amount (Rs.)": total_expense},
            {"Metric": "Net Surplus / (Deficit)", "Amount (Rs.)": net_surplus},
            {"Metric": "Memo: Cheques Pending Clearance", "Amount (Rs.)": maint_pending_cheques},
        ])
        summary_df.to_excel(writer, sheet_name="Income_Expense_Summary", index=False)

        # 2. Receipt Register
        receipts_data = []
        for p in valid_payments:
            flat = flats_by_id.get(p.flat_id)
            receipts_data.append({
                "Receipt No": p.receipt_number,
                "Flat Number": flat.flat_number if flat else "",
                "Payment Date": str(p.payment_date),
                "Amount Received": p.amount_received,
                "Payment Mode": p.payment_mode,
                "Ref/Cheque No": p.upi_reference or p.transaction_ref or p.cheque_number or "",
                "Cheque Status": p.cheque_status,
                "Months Covered": p.months_covered,
                "Created By": p.created_by
            })
        pd.DataFrame(receipts_data).to_excel(writer, sheet_name="Receipt_Register", index=False)

        # 3. Other Income Register
        other_income_data = [
            {
                "Receipt No": o.receipt_number,
                "Income Date": str(o.income_date),
                "Category": o.category,
                "Received From": o.received_from,
                "Description": o.description or "",
                "Amount": o.amount,
                "Payment Mode": o.payment_mode,
                "Created By": o.created_by,
            }
            for o in other_incomes
        ]
        pd.DataFrame(other_income_data).to_excel(writer, sheet_name="Other_Income_Register", index=False)

        # 4. Expense Register
        expenses_data = [
            {
                "Voucher No": e.voucher_number,
                "Expense Date": str(e.expense_date),
                "Category": e.category,
                "Vendor Name": e.vendor_name,
                "Description": e.description,
                "Amount": e.amount,
                "Payment Mode": e.payment_mode,
                "Reference No": e.reference_no or "",
                "Financial Year": e.financial_year,
                "Attachment": e.attachment_path or "",
                "Created By": e.created_by
            }
            for e in expenses
        ]
        pd.DataFrame(expenses_data).to_excel(writer, sheet_name="Expense_Register", index=False)

        # 5. Cash & Bank Transfers Register
        transfers_data = [
            {
                "Transfer ID": tr.id,
                "Transfer Date": str(tr.transfer_date),
                "Transfer Type": tr.transfer_type,
                "Amount": tr.amount,
                "Notes": tr.notes or "",
                "Created By": tr.created_by,
            }
            for tr in transfers
        ]
        pd.DataFrame(transfers_data).to_excel(writer, sheet_name="Cash_Bank_Transfers", index=False)

        # 6. Cash & Bank Reconciliation
        cash_opening = sum(
            float(tr.amount or 0.0) for tr in transfers
            if tr.transfer_type == "OPENING_BALANCE" and "cash" in str(tr.notes or "").lower()
        )
        bank_opening = sum(
            float(tr.amount or 0.0) for tr in transfers
            if tr.transfer_type == "OPENING_BALANCE" and "bank" in str(tr.notes or "").lower()
        )
        cash_maint_in = sum(float(p.amount_received or 0.0) for p in cleared_payments if p.payment_mode == "CASH")
        bank_maint_in = sum(float(p.amount_received or 0.0) for p in cleared_payments if p.payment_mode in ("UPI", "CHEQUE"))
        cash_other_in = sum(float(o.amount or 0.0) for o in other_incomes if o.payment_mode == "CASH")
        bank_other_in = sum(float(o.amount or 0.0) for o in other_incomes if o.payment_mode in ("UPI", "CHEQUE"))
        bank_to_cash = sum(float(tr.amount or 0.0) for tr in transfers if tr.transfer_type == "BANK_TO_CASH")
        cash_to_bank = sum(float(tr.amount or 0.0) for tr in transfers if tr.transfer_type == "CASH_TO_BANK")
        cash_exp_out = sum(float(e.amount or 0.0) for e in expenses if e.payment_mode == "CASH")
        bank_exp_out = sum(float(e.amount or 0.0) for e in expenses if e.payment_mode in ("UPI", "CHEQUE"))

        closing_cash = cash_opening + cash_maint_in + cash_other_in + bank_to_cash - cash_to_bank - cash_exp_out
        closing_bank = bank_opening + bank_maint_in + bank_other_in + cash_to_bank - bank_to_cash - bank_exp_out

        recon_df = pd.DataFrame([
            {"Particulars": "Opening Balance", "Cash (Rs.)": cash_opening, "Bank (Rs.)": bank_opening},
            {"Particulars": "(+) Maintenance Receipts (Realized)", "Cash (Rs.)": cash_maint_in, "Bank (Rs.)": bank_maint_in},
            {"Particulars": "(+) Other Income Receipts", "Cash (Rs.)": cash_other_in, "Bank (Rs.)": bank_other_in},
            {"Particulars": "(+) Contra Transfers In", "Cash (Rs.)": bank_to_cash, "Bank (Rs.)": cash_to_bank},
            {"Particulars": "(-) Contra Transfers Out", "Cash (Rs.)": cash_to_bank, "Bank (Rs.)": bank_to_cash},
            {"Particulars": "(-) Society Expenses Paid", "Cash (Rs.)": cash_exp_out, "Bank (Rs.)": bank_exp_out},
            {"Particulars": "Closing Balance", "Cash (Rs.)": closing_cash, "Bank (Rs.)": closing_bank},
        ])
        recon_df.to_excel(writer, sheet_name="Cash_Bank_Reconciliation", index=False)

        # 7. Member Closing Dues / Advances
        pending_expr = case(
            (MaintenanceBill.total_payable > MaintenanceBill.amount_paid, MaintenanceBill.total_payable - MaintenanceBill.amount_paid),
            else_=0.0,
        )
        dues_by_flat = {
            fid: float(total or 0.0)
            for fid, total in db.query(MaintenanceBill.flat_id, func.sum(pending_expr)).group_by(MaintenanceBill.flat_id).all()
        }
        members_data = [
            {
                "Flat Number": f.flat_number,
                "Block": f.block,
                "Owner Name": owner_by_flat.get(f.id, ""),
                "Occupancy Status": f.occupancy_status,
                "Closing Pending Dues": dues_by_flat.get(f.id, 0.0),
                "Closing Advance Credit": f.advance_credit_balance
            }
            for f in flats
        ]
        pd.DataFrame(members_data).to_excel(writer, sheet_name="Member_Balances", index=False)

        # 8. Audit Log
        logs = db.query(AuditLog).order_by(AuditLog.changed_at.desc()).all()
        logs_data = [
            {
                "Timestamp": str(l.changed_at),
                "Table Name": l.table_name,
                "Record ID": l.record_id,
                "Action": l.action,
                "Description": l.description or "",
                "Changed By": l.changed_by,
                "Old Values": str(l.old_values) if l.old_values else "",
                "New Values": str(l.new_values) if l.new_values else ""
            }
            for l in logs
        ]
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
    if not setting:
        setting = SystemSetting()
        db.add(setting)
        db.commit()
        db.refresh(setting)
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
        db.flush()

    old_values = {
        "society_name": setting.society_name,
        "society_upi_id": setting.society_upi_id,
        "self_occupied_rate": setting.self_occupied_rate,
        "rented_rate": setting.rented_rate,
        "late_fee_amount": setting.late_fee_amount,
        "late_fee_enabled": setting.late_fee_enabled,
        "grace_period_days": setting.grace_period_days,
        "late_fee_frequency": setting.late_fee_frequency,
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
    if req.society_upi_id is not None:
        setting.society_upi_id = req.society_upi_id.strip() or None
    if req.self_occupied_rate is not None:
        setting.self_occupied_rate = req.self_occupied_rate
    if req.rented_rate is not None:
        setting.rented_rate = req.rented_rate
    if req.late_fee_amount is not None:
        setting.late_fee_amount = req.late_fee_amount
    if req.late_fee_enabled is not None:
        setting.late_fee_enabled = req.late_fee_enabled
    if req.grace_period_days is not None:
        setting.grace_period_days = req.grace_period_days
    if req.late_fee_frequency is not None:
        setting.late_fee_frequency = req.late_fee_frequency
    if req.due_day_of_month is not None:
        setting.due_day_of_month = req.due_day_of_month
    if req.receipt_prefix is not None:
        setting.receipt_prefix = req.receipt_prefix
    if req.next_receipt_serial_no is not None:
        if req.next_receipt_serial_no < 1:
            raise HTTPException(status_code=400, detail="Next receipt serial number must be at least 1")
        setting.last_receipt_number = req.next_receipt_serial_no - 1
    if req.receipt_paper_size is not None:
        setting.receipt_paper_size = req.receipt_paper_size
    if req.authorized_signatory_label is not None:
        setting.authorized_signatory_label = req.authorized_signatory_label.strip() or "Authorized Signatory"
    if req.society_logo_data is not None:
        setting.society_logo_data = _validate_image_data_url(req.society_logo_data, "Society logo")
    if req.signature_image_data is not None:
        setting.signature_image_data = _validate_image_data_url(req.signature_image_data, "Signature")
    if req.stamp_image_data is not None:
        setting.stamp_image_data = _validate_image_data_url(req.stamp_image_data, "Society stamp")

    db.commit()
    _clear_cached_receipt_pdfs()
    audit_new = req.dict(exclude_unset=True)
    for img_key in ("society_logo_data", "signature_image_data", "stamp_image_data"):
        if img_key in audit_new:
            audit_new[img_key] = "<updated>" if audit_new[img_key] else "<removed>"
    log_audit(db, "system_settings", setting.id, "UPDATE_SETTINGS", old_values, audit_new, current_user.username)
    return {"message": "Settings updated successfully"}


@app.post("/api/settings/receipt-preview-pdf")
def preview_receipt_pdf(
    req: SettingUpdateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ADMIN_ROLE)
):
    setting = db.query(SystemSetting).first()
    society_name = req.society_name if req.society_name is not None else (setting.society_name if setting else "Rudraksh Society")
    society_address = req.society_address if req.society_address is not None else (setting.society_address if setting else "Ambawadi, Ahmedabad")
    registration_no = req.registration_no if req.registration_no is not None else (setting.registration_no if setting else "REG/2026/001")
    society_upi_id = (req.society_upi_id.strip() if req.society_upi_id is not None else (setting.society_upi_id if setting else "")) or ""
    theme_color = req.receipt_theme_color or (setting.receipt_theme_color if setting else "#02AFF8")
    footer_note = req.receipt_footer_note if req.receipt_footer_note is not None else (setting.receipt_footer_note if setting else "Thank you for timely maintenance payment.")
    paper_size = req.receipt_paper_size or (setting.receipt_paper_size if setting else "A4")
    signatory_label = (req.authorized_signatory_label.strip() if req.authorized_signatory_label is not None else (setting.authorized_signatory_label if setting else "Authorized Signatory")) or "Authorized Signatory"

    logo_data = _validate_image_data_url(req.society_logo_data, "Society logo") if req.society_logo_data is not None else (setting.society_logo_data if setting else None)
    sig_data = _validate_image_data_url(req.signature_image_data, "Signature") if req.signature_image_data is not None else (setting.signature_image_data if setting else None)
    stamp_data = _validate_image_data_url(req.stamp_image_data, "Society stamp") if req.stamp_image_data is not None else (setting.stamp_image_data if setting else None)

    prefix = req.receipt_prefix if req.receipt_prefix is not None else (setting.receipt_prefix if setting else "SOC/2026-27/")
    serial_no = req.next_receipt_serial_no if req.next_receipt_serial_no is not None else ((setting.last_receipt_number or 0) + 1 if setting else 1)
    sample_receipt_no = f"{prefix}{int(serial_no):04d}"

    base_amt = float(req.self_occupied_rate if req.self_occupied_rate is not None else (setting.self_occupied_rate if setting and setting.self_occupied_rate is not None else 500.0))
    late_enabled = req.late_fee_enabled if req.late_fee_enabled is not None else (setting.late_fee_enabled if setting and setting.late_fee_enabled is not None else True)
    late_amt = float(req.late_fee_amount if req.late_fee_amount is not None else (setting.late_fee_amount if setting and setting.late_fee_amount is not None else 100.0)) if late_enabled else 0.0
    total_sample = round(base_amt + late_amt, 2)

    line_items = [
        {"description": "Monthly Maintenance Charge", "detail": date.today().strftime("%b %Y"), "amount": base_amt},
    ]
    if late_amt > 0:
        line_items.append({"description": "Late Payment Fee", "detail": "After Grace Period", "amount": late_amt})

    preview_path = os.path.join(STORAGE_DIR, "reports", "receipt_preview.pdf")
    generate_receipt_pdf({
        "output_path": preview_path,
        "society_name": society_name or "Rudraksh Society",
        "society_address": society_address or "Ambawadi, Ahmedabad",
        "registration_no": registration_no or "REG/2026/001",
        "society_upi_id": society_upi_id,
        "receipt_theme_color": theme_color,
        "receipt_footer_note": footer_note,
        "receipt_paper_size": paper_size,
        "authorized_signatory_label": signatory_label,
        "society_logo_data": logo_data,
        "signature_image_data": sig_data,
        "stamp_image_data": stamp_data,
        "receipt_number": sample_receipt_no,
        "payment_date": str(date.today()),
        "flat_number": "1-101",
        "resident_name": "Rajeshbhai Patel",
        "occupancy_type": "SELF_OCCUPIED",
        "months_covered": date.today().strftime("%b %Y"),
        "payment_mode": "UPI",
        "reference_no": "UPI/4328910021",
        "collected_by": current_user.username,
        "amount_paid": total_sample,
        "remaining_due": 0.0,
        "advance_balance": 0.0,
        "line_items": line_items,
    })
    return FileResponse(
        preview_path,
        media_type="application/pdf",
        filename="Receipt_Preview.pdf",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
        },
    )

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
    _ensure_flat_access(current_user, flat_id)
    flat = db.query(Flat).filter(Flat.id == flat_id).first()
    if not flat:
        raise HTTPException(status_code=404, detail="Flat not found")

    residents = db.query(Resident).filter(Resident.flat_id == flat.id, Resident.is_active == True).all()
    resident_list = [
        {
            "id": r.id,
            "full_name": r.full_name,
            "role": r.role,
            "whatsapp_number": _normalize_whatsapp_number(r.whatsapp_number),
            "email": r.email,
            "receive_whatsapp_bills": r.receive_whatsapp_bills
        }
        for r in residents
    ]

    bills = db.query(MaintenanceBill).filter(MaintenanceBill.flat_id == flat.id).order_by(MaintenanceBill.bill_month.desc()).all()
    setting = db.query(SystemSetting).first()
    if _sync_overdue_late_fees(bills, setting):
        db.commit()

    total_pending_dues = sum(max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) for b in bills)

    payments = db.query(Payment).filter(Payment.flat_id == flat.id).order_by(Payment.payment_date.desc(), Payment.id.desc()).all()

    # Calculate advance coverage & latest advance payment date
    self_rate = float(setting.self_occupied_rate) if setting and setting.self_occupied_rate is not None else 500.0
    rented_rate = float(setting.rented_rate) if setting and setting.rented_rate is not None else 800.0
    monthly_rate = rented_rate if flat.occupancy_status == "RENTED" else self_rate
    adv_balance = round(float(flat.advance_credit_balance or 0.0), 2)
    advance_months_count = int(adv_balance // monthly_rate) if monthly_rate > 0 and adv_balance > 0 else 0

    valid_payments = [p for p in payments if not p.is_void and p.cheque_status != "BOUNCED"]
    latest_advance_payment = next(
        (p for p in valid_payments if float(p.advance_remaining or 0.0) > 0.001),
        next(
            (
                p for p in valid_payments
                if (isinstance(p.allocations, dict) and float(p.allocations.get("advance_added") or 0.0) > 0)
                or "advance" in str(p.months_covered or "").lower()
            ),
            valid_payments[0] if (adv_balance > 0 and valid_payments) else None,
        ),
    )
    advance_paid_date = str(latest_advance_payment.payment_date) if latest_advance_payment else None
    advance_receipt_number = latest_advance_payment.receipt_number if latest_advance_payment else None

    today = date.today()
    current_month_date = today.replace(day=1)
    current_month_key = current_month_date.strftime("%Y-%m")

    paid_bill_months = [b.bill_month for b in bills if b.status == "PAID"]
    if paid_bill_months:
        anchor_month = max(paid_bill_months)
    elif latest_advance_payment and latest_advance_payment.payment_date:
        anchor_month = latest_advance_payment.payment_date.replace(day=1)
    else:
        anchor_month = current_month_date

    unpaid_bill_months = {
        b.bill_month.strftime("%Y-%m")
        for b in bills
        if max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) > 0.001
    }

    advance_covered_months = {}
    covered_till_date = None
    if advance_months_count > 0:
        assigned = 0
        offset = 1
        while assigned < advance_months_count and offset <= 120:
            candidate_month = _add_months(anchor_month, offset)
            candidate_key = candidate_month.strftime("%Y-%m")
            offset += 1
            if candidate_key in unpaid_bill_months:
                continue
            advance_covered_months[candidate_key] = {
                "status": "PAID" if candidate_key <= current_month_key else "ADVANCE_PAID",
                "paid_date": advance_paid_date,
                "receipt_number": advance_receipt_number,
            }
            covered_till_date = candidate_month
            assigned += 1

    covered_till_label = covered_till_date.strftime("%b %Y") if covered_till_date else None
    upcoming_advance_count = sum(1 for item in advance_covered_months.values() if item["status"] == "ADVANCE_PAID")
    arrived_advance_count = sum(1 for item in advance_covered_months.values() if item["status"] == "PAID")
    partial_remainder = round(adv_balance - advance_months_count * monthly_rate, 2) if monthly_rate > 0 and adv_balance > 0 else 0.0
    effective_upcoming_amount = round(
        upcoming_advance_count * monthly_rate + (partial_remainder if partial_remainder > 0.001 else 0.0),
        2,
    ) if upcoming_advance_count > 0 or arrived_advance_count == 0 else 0.0

    bills_by_month_key = {b.bill_month.strftime("%Y-%m"): b for b in bills}
    cur_bill = bills_by_month_key.get(current_month_key)
    cur_adv = advance_covered_months.get(current_month_key)
    if cur_bill:
        cur_rem = max(0.0, float(cur_bill.total_payable or 0.0) - float(cur_bill.amount_paid or 0.0))
        if cur_bill.status == "PAID" or cur_rem <= 0.001:
            current_month_status = "PAID"
        elif float(cur_bill.amount_paid or 0.0) > 0:
            current_month_status = "PARTIAL"
        else:
            current_month_status = "UNPAID"
    elif cur_adv:
        current_month_status = cur_adv["status"]
    else:
        current_month_status = "NO BILL"

    advance_info = {
        "amount": adv_balance,
        "effective_upcoming_amount": effective_upcoming_amount,
        "monthly_rate": monthly_rate,
        "paid_date": advance_paid_date,
        "receipt_number": advance_receipt_number,
        "months_covered_count": advance_months_count,
        "upcoming_advance_count": upcoming_advance_count,
        "covered_till_label": covered_till_label,
        "current_month_label": current_month_date.strftime("%b %Y"),
        "current_month_status": current_month_status,
        "anchor_month": anchor_month.strftime("%Y-%m"),
    }

    advance_schedule = []
    for m_key in sorted(advance_covered_months.keys()):
        if m_key in bills_by_month_key:
            continue
        adv_item = advance_covered_months[m_key]
        m_dt = datetime.strptime(m_key + "-01", "%Y-%m-%d").date()
        advance_schedule.append({
            "id": f"adv-{m_key}",
            "is_advance_schedule": True,
            "bill_month": str(m_dt),
            "month": m_key,
            "month_label": m_dt.strftime("%b %Y"),
            "base_amount": monthly_rate,
            "late_fee": 0.0,
            "total_payable": monthly_rate,
            "amount": monthly_rate,
            "amount_paid": monthly_rate,
            "status": adv_item["status"],
            "paid_date": adv_item["paid_date"],
            "receipt_number": adv_item["receipt_number"],
        })

    # Build 12-month Apr-Mar timeline
    fiscal_start_year = today.year if today.month >= 4 else today.year - 1
    monthly_timeline = []
    for idx in range(12):
        month_num = ((3 + idx) % 12) + 1
        year_num = fiscal_start_year if month_num >= 4 else fiscal_start_year + 1
        m_date = date(year_num, month_num, 1)
        m_key = m_date.strftime("%Y-%m")
        b = bills_by_month_key.get(m_key)
        adv_cover = advance_covered_months.get(m_key)

        if b:
            total_amt = float(b.total_payable or 0.0)
            paid_amt = float(b.amount_paid or 0.0)
            remaining_amt = max(0.0, total_amt - paid_amt)
            if b.status == "PAID" or remaining_amt <= 0.001:
                tile_status = "PAID"
            elif paid_amt > 0:
                tile_status = "PARTIAL"
            else:
                tile_status = "UNPAID"
            monthly_timeline.append({
                "key": m_key,
                "month": m_date.strftime("%b"),
                "year": year_num,
                "month_label": m_date.strftime("%b %Y"),
                "status": tile_status,
                "base_amount": float(b.base_amount or 0.0),
                "late_fee": float(b.late_fee or 0.0),
                "late_fee_waived": bool(b.late_fee_waived),
                "late_fee_waiver_reason": b.late_fee_waiver_reason,
                "amount": total_amt,
                "paid": paid_amt,
                "remaining": remaining_amt,
                "paid_date": str(b.paid_date) if b.paid_date else None,
                "receipt_number": b.receipt_number,
                "is_overdue": bool(tile_status in ("UNPAID", "PARTIAL") and float(b.late_fee or 0.0) > 0),
            })
        elif adv_cover:
            monthly_timeline.append({
                "key": m_key,
                "month": m_date.strftime("%b"),
                "year": year_num,
                "month_label": m_date.strftime("%b %Y"),
                "status": adv_cover["status"],
                "base_amount": monthly_rate,
                "late_fee": 0.0,
                "amount": monthly_rate,
                "paid": monthly_rate,
                "remaining": 0.0,
                "paid_date": adv_cover["paid_date"],
                "receipt_number": adv_cover["receipt_number"],
                "is_overdue": False,
            })
        else:
            is_upcoming = m_key > current_month_key
            monthly_timeline.append({
                "key": m_key,
                "month": m_date.strftime("%b"),
                "year": year_num,
                "month_label": m_date.strftime("%b %Y"),
                "status": "UPCOMING" if is_upcoming else "NO BILL",
                "base_amount": 0.0,
                "late_fee": 0.0,
                "amount": 0.0,
                "paid": 0.0,
                "remaining": 0.0,
                "paid_date": None,
                "receipt_number": None,
                "is_overdue": False,
            })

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
            "late_fee_waived": bool(b.late_fee_waived),
            "late_fee_waiver_reason": b.late_fee_waiver_reason,
            "late_fee_waived_by": b.late_fee_waived_by,
            "late_fee_waived_at": b.late_fee_waived_at.isoformat() if b.late_fee_waived_at else None,
            "late_fee_manual": bool(b.late_fee_manual),
            "total_payable": b.total_payable,
            "amount_paid": b.amount_paid,
            "due_date": str(b.due_date),
            "effective_due_date": str(b.due_date + timedelta(days=int(setting.grace_period_days if setting and setting.grace_period_days is not None else 10))) if b.due_date else None,
            "status": b.status,
            "paid_date": str(b.paid_date) if b.paid_date else None,
            "receipt_number": b.receipt_number
        }
        for b in bills
    ]

    payment_list = []
    for p in payments:
        cov = _compute_dynamic_receipt_coverage(db, p, flat, setting, flat_bills=bills, as_of_date=today)
        payment_list.append({
            "id": p.id,
            "receipt_number": p.receipt_number,
            "flat_id": p.flat_id,
            "amount_received": p.amount_received,
            "payment_date": str(p.payment_date),
            "receipt_url": build_receipt_url(p.id),
            "payment_mode": p.payment_mode,
            "cheque_number": p.cheque_number,
            "bank_name": p.bank_name,
            "cheque_status": p.cheque_status,
            "transaction_ref": p.transaction_ref,
            "upi_reference": p.upi_reference,
            "months_covered": cov["months_covered_display"],
            "allocations": p.allocations,
            "line_items": cov["line_items"],
            "coverage_summary": cov["coverage_summary"],
            "advance_balance": float(flat.advance_credit_balance or 0.0),
            "remaining_due": float(total_pending_dues),
            "settlement_status": cov["dynamic_settlement_status"],
            "advance_remaining": cov["dynamic_advance_remaining"],
            "is_void": p.is_void,
            "void_reason": p.void_reason,
            "created_by": p.created_by
        })

    return {
        "flat": {
            "id": flat.id,
            "block": flat.block,
            "flat_number": flat.flat_number,
            "flat_type": flat.flat_type,
            "occupancy_status": flat.occupancy_status,
            "advance_credit_balance": flat.advance_credit_balance,
            "last_reminded_at": flat.last_reminded_at.isoformat() if flat.last_reminded_at else None,
        },
        "active_residents": resident_list,
        "total_pending_dues": float(total_pending_dues),
        "advance_credit_balance": float(flat.advance_credit_balance),
        "advance_info": advance_info,
        "advance_schedule": advance_schedule,
        "late_fee_policy": {
            "enabled": True if (not setting or setting.late_fee_enabled is None) else bool(setting.late_fee_enabled),
            "amount": float(setting.late_fee_amount) if setting and setting.late_fee_amount is not None else 100.0,
            "grace_period_days": int(setting.grace_period_days) if setting and setting.grace_period_days is not None else 10,
            "frequency": (setting.late_fee_frequency or "ONCE_PER_BILL") if setting else "ONCE_PER_BILL",
        },
        "monthly_timeline": monthly_timeline,
        "bills": bill_list,
        "payments": payment_list
    }


@app.post("/api/bills/{bill_id}/waive-late-fee")
def waive_bill_late_fee(
    bill_id: int,
    req: WaiveLateFeeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(COMMITTEE_ROLES)
):
    bill = db.query(MaintenanceBill).filter(MaintenanceBill.id == bill_id).first()
    if not bill:
        raise HTTPException(status_code=404, detail="Maintenance bill not found")
    if bill.status == "PAID" and float(bill.amount_paid or 0.0) >= float(bill.total_payable or 0.0) - 0.001:
        raise HTTPException(
            status_code=400,
            detail="Cannot waive late fee on a bill that is already fully paid; void the payment receipt first if needed."
        )

    reason = req.reason.strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Please enter a reason for waiving the late fee.")

    old_fee = float(bill.late_fee or 0.0)
    base_component = round(max(0.0, float(bill.total_payable or 0.0) - old_fee), 2)
    if base_component < float(bill.amount_paid or 0.0) - 0.001:
        raise HTTPException(status_code=400, detail="Late fee portion has already been partially or fully paid.")

    bill.late_fee = 0.0
    bill.total_payable = base_component
    bill.late_fee_waived = True
    bill.late_fee_manual = True
    bill.late_fee_waiver_reason = reason
    bill.late_fee_waived_by = current_user.username
    bill.late_fee_waived_at = datetime.utcnow()
    db.commit()

    flat = db.query(Flat).filter(Flat.id == bill.flat_id).first()
    flat_label = flat.flat_number if flat else str(bill.flat_id)
    month_lbl = bill.bill_month.strftime("%b %Y")
    log_audit(
        db=db,
        table_name="maintenance_bills",
        record_id=bill.id,
        action="WAIVE_LATE_FEE",
        old_values={"late_fee": old_fee, "late_fee_waived": False},
        new_values={"late_fee": 0.0, "late_fee_waived": True, "reason": reason},
        user_id=current_user.username,
        description=f"{current_user.username} waived ₹{old_fee:,.2f} late fee for Flat {flat_label} ({month_lbl}) — Reason: {reason}",
    )
    return {"message": f"Late fee waived for {month_lbl}"}


@app.post("/api/bills/{bill_id}/adjust-late-fee")
def adjust_bill_late_fee(
    bill_id: int,
    req: AdjustLateFeeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(COMMITTEE_ROLES)
):
    bill = db.query(MaintenanceBill).filter(MaintenanceBill.id == bill_id).first()
    if not bill:
        raise HTTPException(status_code=404, detail="Maintenance bill not found")
    if bill.status == "PAID" and float(bill.amount_paid or 0.0) >= float(bill.total_payable or 0.0) - 0.001:
        raise HTTPException(
            status_code=400,
            detail="Cannot adjust late fee on a bill that is already fully paid."
        )

    reason = req.reason.strip()
    if not reason:
        raise HTTPException(status_code=400, detail="Please enter a reason for adjusting the late fee.")

    old_fee = float(bill.late_fee or 0.0)
    new_fee = round(float(req.late_fee_amount), 2)
    base_component = round(max(0.0, float(bill.total_payable or 0.0) - old_fee), 2)
    new_total = round(base_component + new_fee, 2)
    if new_total < float(bill.amount_paid or 0.0) - 0.001:
        raise HTTPException(status_code=400, detail="New total payable cannot be less than amount already paid.")

    bill.late_fee = new_fee
    bill.total_payable = new_total
    bill.late_fee_manual = True
    bill.late_fee_waived = (new_fee == 0.0)
    bill.late_fee_waiver_reason = reason
    bill.late_fee_waived_by = current_user.username
    bill.late_fee_waived_at = datetime.utcnow()
    db.commit()

    flat = db.query(Flat).filter(Flat.id == bill.flat_id).first()
    flat_label = flat.flat_number if flat else str(bill.flat_id)
    month_lbl = bill.bill_month.strftime("%b %Y")
    log_audit(
        db=db,
        table_name="maintenance_bills",
        record_id=bill.id,
        action="ADJUST_LATE_FEE",
        old_values={"late_fee": old_fee},
        new_values={"late_fee": new_fee, "reason": reason},
        user_id=current_user.username,
        description=f"{current_user.username} adjusted late fee from ₹{old_fee:,.2f} to ₹{new_fee:,.2f} for Flat {flat_label} ({month_lbl}) — Reason: {reason}",
    )
    return {"message": f"Late fee updated to ₹{new_fee:,.2f} for {month_lbl}"}

@app.get("/api/defaulters")
def get_defaulters(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    _ensure_non_resident(current_user)
    setting = db.query(SystemSetting).first()
    return _build_defaulters_list(db, setting.society_upi_id if setting else None, setting)

@app.get("/api/payments")
def get_payments(
    db: Session = Depends(get_db),
    current_user: User = Depends(ALL_ROLES)
):
    payments_query = db.query(Payment).order_by(Payment.payment_date.desc(), Payment.id.desc())
    if current_user.role == "RESIDENT":
        if not current_user.flat_id:
            return []
        payments_query = payments_query.filter(Payment.flat_id == current_user.flat_id)
    payments = payments_query.all()
    if not payments:
        return []

    flat_ids = list({p.flat_id for p in payments})
    flats_by_id = {
        f.id: f
        for f in db.query(Flat).filter(Flat.id.in_(flat_ids)).all()
    }
    active_residents = (
        db.query(Resident)
        .filter(Resident.flat_id.in_(flat_ids), Resident.is_active == True)
        .all()
    )
    residents_by_flat = {}
    for r in active_residents:
        residents_by_flat.setdefault(r.flat_id, []).append(r)

    setting = db.query(SystemSetting).first()
    all_bills_for_flats = (
        db.query(MaintenanceBill)
        .filter(MaintenanceBill.flat_id.in_(flat_ids))
        .order_by(MaintenanceBill.bill_month.asc())
        .all()
    )
    bills_by_flat = {}
    for b in all_bills_for_flats:
        bills_by_flat.setdefault(b.flat_id, []).append(b)

    result = []
    for p in payments:
        flat = flats_by_id.get(p.flat_id)
        flat_number = flat.flat_number if flat else "N/A"
        primary_res = _pick_primary_resident(residents_by_flat.get(p.flat_id, []))
        resident_name = primary_res.full_name if primary_res else "N/A"
        flat_bills = bills_by_flat.get(p.flat_id, [])
        flat_rem_due = sum(max(0.0, float(b.total_payable or 0.0) - float(b.amount_paid or 0.0)) for b in flat_bills)
        cov = _compute_dynamic_receipt_coverage(db, p, flat, setting, flat_bills=flat_bills)

        result.append({
            "id": p.id,
            "receipt_number": p.receipt_number,
            "flat_id": p.flat_id,
            "flat_number": flat_number,
            "occupancy_status": flat.occupancy_status if flat else "SELF_OCCUPIED",
            "resident_name": resident_name,
            "amount_received": p.amount_received,
            "payment_date": str(p.payment_date),
            "receipt_url": build_receipt_url(p.id),
            "payment_mode": p.payment_mode,
            "cheque_number": p.cheque_number,
            "bank_name": p.bank_name,
            "cheque_status": p.cheque_status,
            "transaction_ref": p.transaction_ref,
            "upi_reference": p.upi_reference,
            "months_covered": cov["months_covered_display"],
            "allocations": p.allocations,
            "line_items": cov["line_items"],
            "coverage_summary": cov["coverage_summary"],
            "advance_balance": float(flat.advance_credit_balance or 0.0) if flat else 0.0,
            "remaining_due": float(flat_rem_due),
            "settlement_status": cov["dynamic_settlement_status"],
            "advance_remaining": cov["dynamic_advance_remaining"],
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
    _ensure_non_resident(current_user)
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
    _ensure_non_resident(current_user)
    return db.query(OtherIncome).order_by(OtherIncome.income_date.desc(), OtherIncome.id.desc()).all()

@app.post("/api/other-income")
def create_other_income(
    req: OtherIncomeCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(ACCOUNTANT_ROLES)
):
    _, receipt_number = _allocate_next_receipt_number(db, suffix="INC-")

    inc_date = req.income_date or date.today()
    other_income = OtherIncome(
        receipt_number=receipt_number,
        income_date=inc_date,
        category=req.category.strip(),
        received_from=req.received_from.strip(),
        description=req.description.strip() if req.description else None,
        amount=round(float(req.amount), 2),
        payment_mode=req.payment_mode.upper(),
        created_by=current_user.username
    )
    db.add(other_income)
    db.commit()

    desc_sentence = f"{current_user.username} recorded other income of ₹{other_income.amount:,.2f} ({req.payment_mode}) from {other_income.received_from} under '{other_income.category}' (Receipt {receipt_number})"
    log_audit(
        db=db,
        table_name="other_incomes",
        record_id=other_income.id,
        action="CREATE_OTHER_INCOME",
        new_values={"receipt_number": receipt_number, "amount": other_income.amount, "mode": req.payment_mode, "category": other_income.category},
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
    _ensure_non_resident(current_user)
    setting = db.query(SystemSetting).first()
    society_upi_id = setting.society_upi_id if setting else None
    defaulters = _build_defaulters_list(db, society_upi_id, setting)

    society_info = {
        "society_name": setting.society_name if setting and setting.society_name else "Rudraksh Society",
        "society_address": setting.society_address if setting and setting.society_address else "Ambawadi, Ahmedabad",
        "registration_no": setting.registration_no if setting and setting.registration_no else "REG/2026/001",
        "receipt_theme_color": setting.receipt_theme_color if setting and setting.receipt_theme_color else "#02AFF8",
        "society_upi_id": society_upi_id,
        "authorized_signatory_label": setting.authorized_signatory_label if setting and setting.authorized_signatory_label else "Authorized Signatory",
        "society_logo_data": setting.society_logo_data if setting else None,
        "signature_image_data": setting.signature_image_data if setting else None,
        "stamp_image_data": setting.stamp_image_data if setting else None,
    }

    pdf_path = generate_defaulters_pdf(defaulters, society_info)
    return FileResponse(
        pdf_path,
        media_type="application/pdf",
        filename="Rudraksh_Society_Defaulters_Notice.pdf",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma": "no-cache",
        },
    )


