from datetime import date
from backend.database import SessionLocal
from backend.models import (
    Flat,
    Resident,
    Payment,
    Expense,
    CashBankTransfer,
    SystemSetting
)


def seed_dummy():
    db = SessionLocal()
    try:
        # 1. Find flat 2-205 and add Resident: Vishesh Devganiya
        flat_205 = db.query(Flat).filter(Flat.flat_number == "2-205").first()
        if flat_205:
            existing_vishesh = db.query(Resident).filter(
                Resident.flat_id == flat_205.id,
                Resident.full_name == "Vishesh Devganiya"
            ).first()
            if not existing_vishesh:
                vishesh = Resident(
                    flat_id=flat_205.id,
                    full_name="Vishesh Devganiya",
                    role="OWNER",
                    whatsapp_number="919876543210",
                    receive_whatsapp_bills=True,
                    is_active=True
                )
                db.add(vishesh)
                print("Added resident Vishesh Devganiya for flat 2-205.")
        else:
            print("Warning: Flat 2-205 not found.")

        # 2. Flat 1-101 set to RENTED with Owner Ramesh Patel and Tenant Amit Shah
        flat_101 = db.query(Flat).filter(Flat.flat_number == "1-101").first()
        if flat_101:
            flat_101.occupancy_status = "RENTED"

            # Owner Ramesh Patel
            existing_ramesh = db.query(Resident).filter(
                Resident.flat_id == flat_101.id,
                Resident.role == "OWNER"
            ).first()
            if not existing_ramesh:
                ramesh = Resident(
                    flat_id=flat_101.id,
                    full_name="Ramesh Patel",
                    role="OWNER",
                    whatsapp_number="919876543211",
                    receive_whatsapp_bills=False,
                    is_active=True
                )
                db.add(ramesh)

            # Tenant Amit Shah
            existing_amit = db.query(Resident).filter(
                Resident.flat_id == flat_101.id,
                Resident.role == "TENANT"
            ).first()
            if not existing_amit:
                amit = Resident(
                    flat_id=flat_101.id,
                    full_name="Amit Shah",
                    role="TENANT",
                    whatsapp_number="919876543212",
                    receive_whatsapp_bills=True,
                    is_active=True
                )
                db.add(amit)
            print("Configured flat 1-101 as RENTED with Ramesh Patel (Owner) & Amit Shah (Tenant).")
        else:
            print("Warning: Flat 1-101 not found.")

        # 3. Cash & Bank Opening Balances
        existing_cash_op = db.query(CashBankTransfer).filter(
            CashBankTransfer.transfer_type == "OPENING_BALANCE",
            CashBankTransfer.notes == "Dummy Cash Opening Balance"
        ).first()

        if not existing_cash_op:
            cash_op = CashBankTransfer(
                transfer_date=date(2026, 4, 1),
                transfer_type="OPENING_BALANCE",
                amount=5000.0,
                notes="Dummy Cash Opening Balance",
                created_by="SEED_DUMMY"
            )
            db.add(cash_op)

        existing_bank_op = db.query(CashBankTransfer).filter(
            CashBankTransfer.transfer_type == "OPENING_BALANCE",
            CashBankTransfer.notes == "Dummy Bank Opening Balance"
        ).first()

        if not existing_bank_op:
            bank_op = CashBankTransfer(
                transfer_date=date(2026, 4, 1),
                transfer_type="OPENING_BALANCE",
                amount=25000.0,
                notes="Dummy Bank Opening Balance",
                created_by="SEED_DUMMY"
            )
            db.add(bank_op)

        # 4. Sample Paid Receipt (SOC/2026-27/0001 for 2-205)
        if flat_205:
            existing_receipt = db.query(Payment).filter(Payment.receipt_number == "SOC/2026-27/0001").first()
            if not existing_receipt:
                receipt = Payment(
                    receipt_number="SOC/2026-27/0001",
                    flat_id=flat_205.id,
                    amount_received=500.0,
                    payment_date=date(2026, 4, 5),
                    payment_mode="UPI",
                    transaction_ref="UPI123456789",
                    months_covered="April 2026",
                    is_void=False,
                    created_by="SEED_DUMMY"
                )
                db.add(receipt)

        # 5. Sample Expense (Lift AMC ₹3,500 via UPI)
        existing_expense = db.query(Expense).filter(Expense.voucher_number == "VOUCH-2026-001").first()
        if not existing_expense:
            expense = Expense(
                voucher_number="VOUCH-2026-001",
                expense_date=date(2026, 4, 10),
                category="Maintenance",
                vendor_name="Otis Elevators",
                description="Lift AMC Service Charge",
                amount=3500.0,
                payment_mode="UPI",
                financial_year="2026-27",
                created_by="SEED_DUMMY"
            )
            db.add(expense)

        # 6. Update SystemSetting last_receipt_number = 1
        setting = db.query(SystemSetting).first()
        if setting:
            setting.last_receipt_number = 1

        db.commit()
        print("Dummy data seeded successfully.")

    except Exception as e:
        db.rollback()
        print(f"Error during dummy seeding: {e}")
    finally:
        db.close()


if __name__ == "__main__":
    seed_dummy()
