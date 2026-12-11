import os
import pandas as pd


def generate_template():
    output_path = os.path.join(os.path.dirname(__file__), "..", "society_past_data_template.xlsx")
    output_path = os.path.abspath(output_path)

    # 1. Flats_Residents Sheet
    flats_residents_data = [
        {
            "flat_number": "1-001",
            "occupancy_status": "SELF_OCCUPIED",
            "owner_name": "Ramesh Patel",
            "owner_whatsapp": "9876543210",
            "tenant_name": "",
            "tenant_whatsapp": "",
            "receive_whatsapp_bills": "OWNER",
            "pending_dues_amount": 0.0,
            "advance_credit_amount": 500.0,
        },
        {
            "flat_number": "1-002",
            "occupancy_status": "RENTED",
            "owner_name": "Suresh Shah",
            "owner_whatsapp": "9876543211",
            "tenant_name": "Amit Kumar",
            "tenant_whatsapp": "9876543212",
            "receive_whatsapp_bills": "BOTH",
            "pending_dues_amount": 1600.0,
            "advance_credit_amount": 0.0,
        },
    ]

    # 2. Past_Receipts Sheet
    past_receipts_data = [
        {
            "receipt_number": "SOC/2025-26/0481",
            "flat_number": "1-001",
            "payment_date": "2026-03-05",
            "amount_received": 1000.0,
            "payment_mode": "UPI",
            "cheque_number": "",
            "bank_name": "",
            "cheque_status": "CLEARED",
            "months_covered": "Jan 2026, Feb 2026",
        },
        {
            "receipt_number": "SOC/2025-26/0482",
            "flat_number": "1-002",
            "payment_date": "2026-03-08",
            "amount_received": 800.0,
            "payment_mode": "CASH",
            "cheque_number": "",
            "bank_name": "",
            "cheque_status": "CLEARED",
            "months_covered": "Feb 2026",
        },
    ]

    # 3. Past_Expenses Sheet
    past_expenses_data = [
        {
            "voucher_number": "VOUCH-2025-01",
            "expense_date": "2026-03-01",
            "category": "Security Guard Salary",
            "vendor_name": "Apex Security Agency",
            "description": "Feb 2026 salary payment",
            "amount": 15000.0,
            "payment_mode": "UPI",
            "financial_year": "2025-26",
        }
    ]

    # 4. Opening_Balances Sheet
    opening_balances_data = [
        {
            "cash_in_hand": 5000.0,
            "bank_balance": 125000.0,
            "as_of_date": "2026-04-01",
            "last_receipt_number_int": 482,
        }
    ]

    with pd.ExcelWriter(output_path, engine="openpyxl") as writer:
        pd.DataFrame(flats_residents_data).to_excel(writer, sheet_name="Flats_Residents", index=False)
        pd.DataFrame(past_receipts_data).to_excel(writer, sheet_name="Past_Receipts", index=False)
        pd.DataFrame(past_expenses_data).to_excel(writer, sheet_name="Past_Expenses", index=False)
        pd.DataFrame(opening_balances_data).to_excel(writer, sheet_name="Opening_Balances", index=False)

    print(f"Template created at: {output_path}")


if __name__ == "__main__":
    generate_template()
