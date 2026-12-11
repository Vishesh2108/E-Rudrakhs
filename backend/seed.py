import sys
import os
from passlib.context import CryptContext

from backend.database import engine, SessionLocal, Base
from backend.models import (
    SystemSetting,
    User,
    Flat,
    Resident,
    MaintenanceBill,
    Payment,
    Expense,
    CashBankTransfer,
    AuditLog
)

pwd_context = CryptContext(schemes=["bcrypt"], deprecated="auto")


def hash_password(password: str) -> str:
    return pwd_context.hash(password)


def seed():
    # Create all tables in PostgreSQL
    Base.metadata.create_all(bind=engine)

    db = SessionLocal()
    try:
        # 1. Check/Insert SystemSetting
        system_setting = db.query(SystemSetting).first()
        if not system_setting:
            system_setting = SystemSetting(
                society_name="Rudraksh Society",
                self_occupied_rate=500.0,
                rented_rate=800.0,
                late_fee_amount=100.0,
                due_day_of_month=10,
                receipt_prefix="SOC/2026-27/",
                last_receipt_number=0
            )
            db.add(system_setting)
            print("Inserted default SystemSetting.")

        # 2. Check/Insert Admin User
        admin_user = db.query(User).filter(User.username == "admin").first()
        if not admin_user:
            admin_user = User(
                username="admin",
                password_hash=hash_password("admin123"),
                role="SUPER_ADMIN",
                is_active=True
            )
            db.add(admin_user)
            print("Inserted default admin user.")

        # 3. Generate Flats for Block 1 and Block 2
        # Floors: 0 (Ground), 1, 2, 3, 4, 5, 6
        # Flat numbers per floor: 01 to 08
        floors = range(0, 7)  # 0 to 6
        blocks = [1, 2]

        flats_to_add = []
        for block in blocks:
            for floor in floors:
                for unit in range(1, 9):  # 1 to 8
                    flat_num_str = f"{block}-{floor}{unit:02d}"
                    existing_flat = db.query(Flat).filter(Flat.flat_number == flat_num_str).first()
                    if not existing_flat:
                        flat_obj = Flat(
                            block=f"Block {block}",
                            flat_number=flat_num_str,
                            flat_type="1 BHK",
                            occupancy_status="SELF_OCCUPIED",
                            advance_credit_balance=0.0
                        )
                        flats_to_add.append(flat_obj)

        if flats_to_add:
            db.bulk_save_objects(flats_to_add)
            print(f"Inserted {len(flats_to_add)} flats.")
        else:
            print("Flats already seeded.")

        db.commit()
        print("Seeding completed successfully.")

    except Exception as e:
        db.rollback()
        print(f"Error during seeding: {e}")
    finally:
        db.close()


if __name__ == "__main__":
    seed()
