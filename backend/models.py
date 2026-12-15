from datetime import datetime
from sqlalchemy import Column, Integer, String, Float, Boolean, Date, ForeignKey, DateTime, JSON, Text
from sqlalchemy.orm import relationship
from backend.database import Base


class SystemSetting(Base):
    __tablename__ = "system_settings"

    id = Column(Integer, primary_key=True, index=True)
    society_name = Column(String, nullable=True)
    society_address = Column(String, default="Ambawadi, Ahmedabad")
    registration_no = Column(String, default="REG/2026/001")
    receipt_theme_color = Column(String, default="#02AFF8")
    receipt_footer_note = Column(String, default="Thank you for timely maintenance payment.")
    self_occupied_rate = Column(Float, default=500.0)
    rented_rate = Column(Float, default=800.0)
    late_fee_amount = Column(Float, default=100.0)
    late_fee_enabled = Column(Boolean, default=True)
    grace_period_days = Column(Integer, default=10)
    late_fee_frequency = Column(String, default="ONCE_PER_BILL")  # ONCE_PER_BILL, ONCE_PER_PAYMENT, MONTHLY_RECURRING
    due_day_of_month = Column(Integer, default=10)
    receipt_prefix = Column(String, default="SOC/2026-27/")
    last_receipt_number = Column(Integer, default=0)
    society_upi_id = Column(String, nullable=True)
    receipt_paper_size = Column(String, default="A4")  # A4 or A5
    authorized_signatory_label = Column(String, default="Authorized Signatory")
    society_logo_data = Column(Text, nullable=True)
    signature_image_data = Column(Text, nullable=True)
    stamp_image_data = Column(Text, nullable=True)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, unique=True, index=True, nullable=False)
    password_hash = Column(String, nullable=False)
    role = Column(String, nullable=False)  # SUPER_ADMIN, COMMITTEE_MEMBER, ACCOUNTANT, RESIDENT
    flat_id = Column(Integer, ForeignKey("flats.id"), nullable=True)
    is_active = Column(Boolean, default=True)

    flat = relationship("Flat", back_populates="users")


class Flat(Base):
    __tablename__ = "flats"

    id = Column(Integer, primary_key=True, index=True)
    block = Column(String, nullable=False)  # Block 1 or Block 2
    flat_number = Column(String, unique=True, index=True, nullable=False)  # e.g. 1-001 to 1-608, 2-001 to 2-608
    flat_type = Column(String, default="1 BHK")
    occupancy_status = Column(String, default="SELF_OCCUPIED")
    advance_credit_balance = Column(Float, default=0.0)
    last_reminded_at = Column(DateTime, nullable=True)

    users = relationship("User", back_populates="flat")
    residents = relationship("Resident", back_populates="flat")
    maintenance_bills = relationship("MaintenanceBill", back_populates="flat")
    payments = relationship("Payment", back_populates="flat")


class Resident(Base):
    __tablename__ = "residents"

    id = Column(Integer, primary_key=True, index=True)
    flat_id = Column(Integer, ForeignKey("flats.id"), nullable=False)
    full_name = Column(String, nullable=False)
    role = Column(String, nullable=False)  # OWNER or TENANT
    whatsapp_number = Column(String, nullable=True)
    email = Column(String, nullable=True)
    receive_whatsapp_bills = Column(Boolean, default=True)
    is_active = Column(Boolean, default=True)
    move_in_date = Column(Date, nullable=True)
    move_out_date = Column(Date, nullable=True)

    flat = relationship("Flat", back_populates="residents")


class MaintenanceBill(Base):
    __tablename__ = "maintenance_bills"

    id = Column(Integer, primary_key=True, index=True)
    flat_id = Column(Integer, ForeignKey("flats.id"), nullable=False)
    bill_month = Column(Date, nullable=False)
    base_amount = Column(Float, nullable=False)
    arrears_amount = Column(Float, default=0.0)
    late_fee = Column(Float, default=0.0)
    late_fee_waived = Column(Boolean, default=False)
    late_fee_waiver_reason = Column(String, nullable=True)
    late_fee_waived_by = Column(String, nullable=True)
    late_fee_waived_at = Column(DateTime, nullable=True)
    late_fee_manual = Column(Boolean, default=False)
    total_payable = Column(Float, nullable=False)
    amount_paid = Column(Float, default=0.0)
    due_date = Column(Date, nullable=False)
    status = Column(String, default="UNPAID")
    paid_date = Column(Date, nullable=True)
    receipt_number = Column(String, nullable=True)

    flat = relationship("Flat", back_populates="maintenance_bills")


class Payment(Base):
    __tablename__ = "payments"

    id = Column(Integer, primary_key=True, index=True)
    receipt_number = Column(String, unique=True, index=True, nullable=False)
    flat_id = Column(Integer, ForeignKey("flats.id"), nullable=False)
    amount_received = Column(Float, nullable=False)
    payment_date = Column(Date, nullable=False)
    payment_mode = Column(String, nullable=False)  # CASH, UPI, CHEQUE
    cheque_number = Column(String, nullable=True)
    bank_name = Column(String, nullable=True)
    cheque_status = Column(String, default="CLEARED")
    transaction_ref = Column(String, nullable=True)
    upi_reference = Column(String, nullable=True)
    months_covered = Column(String, nullable=True)
    settlement_status = Column(String, default="PAID")  # ADVANCE, PAID
    advance_remaining = Column(Float, default=0.0)
    is_void = Column(Boolean, default=False)
    void_reason = Column(String, nullable=True)
    allocations = Column(JSON, nullable=True)
    whatsapp_sent_at = Column(DateTime, nullable=True)
    created_by = Column(String, nullable=True)

    flat = relationship("Flat", back_populates="payments")


class Expense(Base):
    __tablename__ = "expenses"

    id = Column(Integer, primary_key=True, index=True)
    voucher_number = Column(String, unique=True, index=True, nullable=False)
    expense_date = Column(Date, nullable=False)
    category = Column(String, nullable=False)
    vendor_name = Column(String, nullable=True)
    description = Column(String, nullable=True)
    amount = Column(Float, nullable=False)
    payment_mode = Column(String, nullable=False)
    reference_no = Column(String, nullable=True)
    attachment_path = Column(String, nullable=True)
    financial_year = Column(String, nullable=True)
    created_by = Column(String, nullable=True)


class CashBankTransfer(Base):
    __tablename__ = "cash_bank_transfers"

    id = Column(Integer, primary_key=True, index=True)
    transfer_date = Column(Date, nullable=False)
    transfer_type = Column(String, nullable=False)  # CASH_TO_BANK, BANK_TO_CASH, OPENING_BALANCE
    amount = Column(Float, nullable=False)
    notes = Column(String, nullable=True)
    created_by = Column(String, nullable=True)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id = Column(Integer, primary_key=True, index=True)
    table_name = Column(String, nullable=False)
    record_id = Column(Integer, nullable=False)
    action = Column(String, nullable=False)
    description = Column(String, nullable=True)
    old_values = Column(JSON, nullable=True)
    new_values = Column(JSON, nullable=True)
    changed_by = Column(String, nullable=True)
    changed_at = Column(DateTime, default=datetime.utcnow)


class Category(Base):
    __tablename__ = "categories"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, unique=True, index=True, nullable=False)
    type = Column(String, nullable=False)  # 'EXPENSE' or 'INCOME'


class OtherIncome(Base):
    __tablename__ = "other_incomes"

    id = Column(Integer, primary_key=True, index=True)
    receipt_number = Column(String, unique=True, index=True, nullable=False)
    income_date = Column(Date, nullable=False)
    category = Column(String, nullable=False)
    received_from = Column(String, nullable=False)
    description = Column(String, nullable=True)
    amount = Column(Float, nullable=False)
    payment_mode = Column(String, nullable=False)  # 'CASH', 'UPI', 'CHEQUE'
    created_by = Column(String, nullable=True)
