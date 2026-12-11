import os
from datetime import datetime, date
import pandas as pd

from backend.database import SessionLocal
from backend.models import (
    Flat,
    Resident,
    MaintenanceBill,
    Payment,
    Expense,
    CashBankTransfer,
    SystemSetting,
)


def parse_date(val):
    if pd.isna(val) or val is None or str(val).strip() == "":
        return None
    if isinstance(val, (datetime, date)):
        return val if isinstance(val, date) else val.date()
    try:
        return datetime.strptime(str(val).strip(), "%Y-%m-%d").date()
    except Exception:
        return None


def import_past_data(file_path: str = None):
    if file_path is None:
        file_path = os.path.join(os.path.dirname(__file__), "..", "society_past_data_template.xlsx")
    file_path = os.path.abspath(file_path)

    if not os.path.exists(file_path):
        print(f"File not found: {file_path}")
        return

    excel_data = pd.read_excel(file_path, sheet_name=None)
    db = SessionLocal()

    try:
        # ----------------------------------------------------
        # 1. Process Flats_Residents Sheet
        # ----------------------------------------------------
        if "Flats_Residents" in excel_data:
            df_flats = excel_data["Flats_Residents"]
            for _, row in df_flats.iterrows():
                flat_num = str(row.get("flat_number", "")).strip()
                if not flat_num or pd.isna(row.get("flat_number")):
                    continue

                flat = db.query(Flat).filter(Flat.flat_number == flat_num).first()
                if not flat:
                    print(f"Warning: Flat {flat_num} not found in database. Skipping row.")
                    continue

                # Update flat attributes
                occupancy_status = str(row.get("occupancy_status", "SELF_OCCUPIED")).strip().upper()
                if occupancy_status in ["SELF_OCCUPIED", "RENTED", "VACANT"]:
                    flat.occupancy_status = occupancy_status

                adv_credit = row.get("advance_credit_amount", 0.0)
                flat.advance_credit_balance = float(adv_credit) if not pd.isna(adv_credit) else 0.0

                recv_bills_pref = str(row.get("receive_whatsapp_bills", "OWNER")).strip().upper()

                # Owner Resident
                owner_name = str(row.get("owner_name", "")).strip() if not pd.isna(row.get("owner_name")) else ""
                owner_whatsapp = str(row.get("owner_whatsapp", "")).strip() if not pd.isna(row.get("owner_whatsapp")) else ""

                if owner_name:
                    recv_wa_owner = recv_bills_pref in ["OWNER", "BOTH"]
                    existing_owner = db.query(Resident).filter(
                        Resident.flat_id == flat.id,
                        Resident.role == "OWNER"
                    ).first()

                    if existing_owner:
                        existing_owner.full_name = owner_name
                        existing_owner.whatsapp_number = owner_whatsapp
                        existing_owner.receive_whatsapp_bills = recv_wa_owner
                        existing_owner.is_active = True
                    else:
                        new_owner = Resident(
                            flat_id=flat.id,
                            full_name=owner_name,
                            role="OWNER",
                            whatsapp_number=owner_whatsapp,
                            receive_whatsapp_bills=recv_wa_owner,
                            is_active=True
                        )
                        db.add(new_owner)

                # Tenant Resident
                tenant_name = str(row.get("tenant_name", "")).strip() if not pd.isna(row.get("tenant_name")) else ""
                tenant_whatsapp = str(row.get("tenant_whatsapp", "")).strip() if not pd.isna(row.get("tenant_whatsapp")) else ""

                if tenant_name and occupancy_status == "RENTED":
                    recv_wa_tenant = recv_bills_pref in ["TENANT", "BOTH"]
                    existing_tenant = db.query(Resident).filter(
                        Resident.flat_id == flat.id,
                        Resident.role == "TENANT"
                    ).first()

                    if existing_tenant:
                        existing_tenant.full_name = tenant_name
                        existing_tenant.whatsapp_number = tenant_whatsapp
                        existing_tenant.receive_whatsapp_bills = recv_wa_tenant
                        existing_tenant.is_active = True
                    else:
                        new_tenant = Resident(
                            flat_id=flat.id,
                            full_name=tenant_name,
                            role="TENANT",
                            whatsapp_number=tenant_whatsapp,
                            receive_whatsapp_bills=recv_wa_tenant,
                            is_active=True
                        )
                        db.add(new_tenant)

                # Opening Maintenance Bill for Pending Dues
                pending_dues = row.get("pending_dues_amount", 0.0)
                pending_dues_val = float(pending_dues) if not pd.isna(pending_dues) else 0.0

                if pending_dues_val > 0:
                    # Check if an opening dues bill already exists
                    existing_opening_bill = db.query(MaintenanceBill).filter(
                        MaintenanceBill.flat_id == flat.id,
                        MaintenanceBill.status == "OPENING_BALANCE"
                    ).first()

                    if not existing_opening_bill:
                        opening_bill = MaintenanceBill(
                            flat_id=flat.id,
                            bill_month=date(2026, 3, 1),
                            base_amount=0.0,
                            arrears_amount=pending_dues_val,
                            late_fee=0.0,
                            total_payable=pending_dues_val,
                            amount_paid=0.0,
                            due_date=date(2026, 3, 10),
                            status="OPENING_BALANCE"
                        )
                        db.add(opening_bill)

        # ----------------------------------------------------
        # 2. Process Past_Receipts Sheet
        # ----------------------------------------------------
        if "Past_Receipts" in excel_data:
            df_receipts = excel_data["Past_Receipts"]
            for _, row in df_receipts.iterrows():
                receipt_no = str(row.get("receipt_number", "")).strip()
                flat_num = str(row.get("flat_number", "")).strip()

                if not receipt_no or pd.isna(row.get("receipt_number")):
                    continue

                # Skip duplicates
                existing_payment = db.query(Payment).filter(Payment.receipt_number == receipt_no).first()
                if existing_payment:
                    continue

                flat = db.query(Flat).filter(Flat.flat_number == flat_num).first()
                if not flat:
                    print(f"Warning: Flat {flat_num} not found for receipt {receipt_no}. Skipping.")
                    continue

                payment_date_val = parse_date(row.get("payment_date")) or date.today()
                amount_rec = float(row.get("amount_received", 0.0)) if not pd.isna(row.get("amount_received")) else 0.0

                payment_obj = Payment(
                    receipt_number=receipt_no,
                    flat_id=flat.id,
                    amount_received=amount_rec,
                    payment_date=payment_date_val,
                    payment_mode=str(row.get("payment_mode", "CASH")).strip().upper(),
                    cheque_number=str(row.get("cheque_number", "")).strip() if not pd.isna(row.get("cheque_number")) else None,
                    bank_name=str(row.get("bank_name", "")).strip() if not pd.isna(row.get("bank_name")) else None,
                    cheque_status=str(row.get("cheque_status", "CLEARED")).strip().upper(),
                    months_covered=str(row.get("months_covered", "")).strip() if not pd.isna(row.get("months_covered")) else None,
                    is_void=False,
                    created_by="IMPORT_SCRIPT"
                )
                db.add(payment_obj)

        # ----------------------------------------------------
        # 3. Process Past_Expenses Sheet
        # ----------------------------------------------------
        if "Past_Expenses" in excel_data:
            df_expenses = excel_data["Past_Expenses"]
            for _, row in df_expenses.iterrows():
                voucher_no = str(row.get("voucher_number", "")).strip()
                if not voucher_no or pd.isna(row.get("voucher_number")):
                    continue

                # Skip duplicates
                existing_expense = db.query(Expense).filter(Expense.voucher_number == voucher_no).first()
                if existing_expense:
                    continue

                exp_date_val = parse_date(row.get("expense_date")) or date.today()
                exp_amount = float(row.get("amount", 0.0)) if not pd.isna(row.get("amount")) else 0.0

                expense_obj = Expense(
                    voucher_number=voucher_no,
                    expense_date=exp_date_val,
                    category=str(row.get("category", "General")).strip(),
                    vendor_name=str(row.get("vendor_name", "")).strip() if not pd.isna(row.get("vendor_name")) else None,
                    description=str(row.get("description", "")).strip() if not pd.isna(row.get("description")) else None,
                    amount=exp_amount,
                    payment_mode=str(row.get("payment_mode", "CASH")).strip().upper(),
                    financial_year=str(row.get("financial_year", "")).strip() if not pd.isna(row.get("financial_year")) else None,
                    created_by="IMPORT_SCRIPT"
                )
                db.add(expense_obj)

        # ----------------------------------------------------
        # 4. Process Opening_Balances Sheet
        # ----------------------------------------------------
        if "Opening_Balances" in excel_data:
            df_balances = excel_data["Opening_Balances"]
            if not df_balances.empty:
                row = df_balances.iloc[0]
                as_of_date_val = parse_date(row.get("as_of_date")) or date.today()

                cash_bal = float(row.get("cash_in_hand", 0.0)) if not pd.isna(row.get("cash_in_hand")) else 0.0
                bank_bal = float(row.get("bank_balance", 0.0)) if not pd.isna(row.get("bank_balance")) else 0.0

                if cash_bal > 0:
                    cash_transfer = CashBankTransfer(
                        transfer_date=as_of_date_val,
                        transfer_type="OPENING_BALANCE",
                        amount=cash_bal,
                        notes="Opening Cash Balance",
                        created_by="IMPORT_SCRIPT"
                    )
                    db.add(cash_transfer)

                if bank_bal > 0:
                    bank_transfer = CashBankTransfer(
                        transfer_date=as_of_date_val,
                        transfer_type="OPENING_BALANCE",
                        amount=bank_bal,
                        notes="Opening Bank Balance",
                        created_by="IMPORT_SCRIPT"
                    )
                    db.add(bank_transfer)

                last_rcpt_num = row.get("last_receipt_number_int")
                if not pd.isna(last_rcpt_num):
                    setting = db.query(SystemSetting).first()
                    if setting:
                        setting.last_receipt_number = int(last_rcpt_num)

        db.commit()
        print("Data imported successfully.")

    except Exception as e:
        db.rollback()
        print(f"Error during import: {e}")
    finally:
        db.close()


if __name__ == "__main__":
    import_past_data()
