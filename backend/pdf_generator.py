import base64
import io
import os
from datetime import datetime
from typing import Optional
from xml.sax.saxutils import escape
from PIL import Image as PILImage
from reportlab.lib.pagesizes import A5, A4, landscape
from reportlab.lib import colors
from reportlab.platypus import (
    SimpleDocTemplate,
    Paragraph,
    Spacer,
    Table,
    TableStyle,
    KeepInFrame,
    Image as RLImage,
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle


def _clean_pdf_text(value) -> str:
    return escape(str(value if value is not None else "").replace(chr(0x20B9), "Rs. "))


def _safe_theme_color(theme_hex: str):
    try:
        return colors.HexColor(theme_hex or "#02AFF8")
    except Exception:
        return colors.HexColor("#02AFF8")


def _tint_color(base_color, white_mix: float = 0.90):
    return colors.Color(
        base_color.red + (1.0 - base_color.red) * white_mix,
        base_color.green + (1.0 - base_color.green) * white_mix,
        base_color.blue + (1.0 - base_color.blue) * white_mix,
    )


def _decode_data_url_to_rl_image(data_url: Optional[str], max_w: float, max_h: float) -> Optional[RLImage]:
    if not data_url or not isinstance(data_url, str) or ";base64," not in data_url:
        return None
    try:
        _, b64_part = data_url.split(";base64,", 1)
        raw_bytes = base64.b64decode(b64_part)
        pil_img = PILImage.open(io.BytesIO(raw_bytes))
        orig_w, orig_h = pil_img.size
        if orig_w <= 0 or orig_h <= 0:
            return None
        if pil_img.mode not in ("RGB", "RGBA"):
            pil_img = pil_img.convert("RGBA")
        out_buf = io.BytesIO()
        pil_img.save(out_buf, format="PNG")
        out_buf.seek(0)
        scale = min(max_w / float(orig_w), max_h / float(orig_h))
        return RLImage(out_buf, width=orig_w * scale, height=orig_h * scale)
    except Exception:
        return None


def _format_display_date(value) -> str:
    raw = str(value or "")[:10]
    if not raw:
        return "N/A"
    try:
        return datetime.strptime(raw, "%Y-%m-%d").strftime("%d-%m-%Y")
    except ValueError:
        return raw


def _under_thousand_to_words(number: int) -> str:
    ones = (
        "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
        "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
        "Seventeen", "Eighteen", "Nineteen",
    )
    tens = ("", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety")

    words = []
    hundreds, remainder = divmod(number, 100)
    if hundreds:
        words.extend((ones[hundreds], "Hundred"))
        if remainder:
            words.append("and")
    if remainder < 20:
        if remainder:
            words.append(ones[remainder])
    else:
        ten, unit = divmod(remainder, 10)
        words.append(tens[ten])
        if unit:
            words.append(ones[unit])
    return " ".join(words) or "Zero"


def _integer_to_indian_words(number: int) -> str:
    if number >= 10000000:
        crore, remainder = divmod(number, 10000000)
        words = f"{_integer_to_indian_words(crore)} Crore"
        return f"{words} {_integer_to_indian_words(remainder)}" if remainder else words
    if number >= 100000:
        lakh, remainder = divmod(number, 100000)
        words = f"{_integer_to_indian_words(lakh)} Lakh"
        return f"{words} {_integer_to_indian_words(remainder)}" if remainder else words
    if number >= 1000:
        thousand, remainder = divmod(number, 1000)
        words = f"{_integer_to_indian_words(thousand)} Thousand"
        return f"{words} {_integer_to_indian_words(remainder)}" if remainder else words
    return _under_thousand_to_words(number)


def _amount_in_words(amount: float) -> str:
    absolute_amount = round(abs(float(amount)), 2)
    rupees = int(absolute_amount)
    paise = int(round((absolute_amount - rupees) * 100))
    if paise == 100:
        rupees += 1
        paise = 0

    words = f"Rupees {_integer_to_indian_words(rupees)}"
    if paise:
        words += f" and Paise {_integer_to_indian_words(paise)}"
    return f"{'Minus ' if amount < 0 else ''}{words} Only"


def generate_receipt_pdf(data: dict) -> str:
    """
    Generates a modern, print-friendly A4 or A5 PDF maintenance receipt and returns the file path.
    """
    if data.get("output_path"):
        pdf_path = data["output_path"]
        os.makedirs(os.path.dirname(pdf_path), exist_ok=True)
    else:
        safe_receipt_number = data["receipt_number"].replace("/", "_").replace("\\", "_")
        output_dir = os.path.join(os.path.dirname(__file__), "..", "storage", "receipts")
        os.makedirs(output_dir, exist_ok=True)
        pdf_path = os.path.join(output_dir, f"{safe_receipt_number}.pdf")

    paper_size = str(data.get("receipt_paper_size") or "A4").upper()
    is_a5 = paper_size == "A5"
    active_pagesize = landscape(A5) if is_a5 else A4

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=active_pagesize,
        rightMargin=22 if is_a5 else 34,
        leftMargin=22 if is_a5 else 34,
        topMargin=16 if is_a5 else 26,
        bottomMargin=16 if is_a5 else 26,
    )
    story = []
    styles = getSampleStyleSheet()
    usable_width = doc.width

    theme_color = _safe_theme_color(data.get("receipt_theme_color"))
    tint_bg = _tint_color(theme_color, 0.91)
    slate_900 = colors.HexColor("#0F172A")
    slate_700 = colors.HexColor("#334155")
    slate_500 = colors.HexColor("#64748B")
    slate_200 = colors.HexColor("#E2E8F0")
    slate_50 = colors.HexColor("#F8FAFC")

    society_name = data.get("society_name") or "Rudraksh Society"
    society_address = data.get("society_address") or "Ambawadi, Ahmedabad"
    registration_no = data.get("registration_no") or "REG/2026/001"
    society_upi_id = data.get("society_upi_id") or ""
    footer_note = data.get("receipt_footer_note") or "Thank you for timely maintenance payment."
    signatory_label = data.get("authorized_signatory_label") or "Authorized Signatory"
    payment_date = _format_display_date(data.get("payment_date", ""))
    amount_paid = float(data.get("amount_paid", 0.0))
    remaining_due = float(data.get("remaining_due", 0.0))
    advance_balance = float(data.get("advance_balance", 0.0))
    months_covered = data.get("months_covered") or "N/A"
    collected_by = data.get("collected_by") or ""
    is_void = bool(data.get("is_void"))
    void_reason = data.get("void_reason") or ""
    cheque_status = str(data.get("cheque_status") or "CLEARED").upper()
    settlement_status = str(data.get("settlement_status") or "PAID").upper()
    is_advance_unadjusted = settlement_status == "ADVANCE" or float(data.get("advance_remaining") or 0.0) > 0.001
    occupancy = str(data.get("occupancy_status") or data.get("occupancy_type") or "").upper()
    occupancy = {
        "SELF_OCCUPIED": "Self-Occupied",
        "SELF-OCCUPIED": "Self-Occupied",
        "RENTED": "Rented",
        "VACANT": "Vacant",
    }.get(occupancy, str(data.get("occupancy_status") or data.get("occupancy_type") or "N/A"))
    raw_mode = str(data.get("payment_mode") or "N/A").upper()
    payment_mode = "UPI" if raw_mode == "UPI" else raw_mode.replace("_", " ").title()

    if is_void:
        status_label = "VOID / CANCELLED"
        status_bg = colors.HexColor("#FEF2F2")
        status_fg = colors.HexColor("#B91C1C")
    elif raw_mode == "CHEQUE" and cheque_status == "BOUNCED":
        status_label = "CHEQUE BOUNCED"
        status_bg = colors.HexColor("#FEF2F2")
        status_fg = colors.HexColor("#B91C1C")
    elif raw_mode == "CHEQUE" and cheque_status == "PENDING":
        status_label = "PENDING CLEARANCE"
        status_bg = colors.HexColor("#FFFBEB")
        status_fg = colors.HexColor("#B45309")
    elif is_advance_unadjusted:
        status_label = "ADVANCE"
        status_bg = colors.HexColor("#E0F2FE")
        status_fg = colors.HexColor("#0369A1")
    else:
        status_label = "PAID"
        status_bg = colors.HexColor("#ECFDF5")
        status_fg = colors.HexColor("#047857")

    f_title = 14 if is_a5 else 17
    f_lg = 10.5 if is_a5 else 12
    f_md = 8.5 if is_a5 else 9.5
    f_sm = 7.5 if is_a5 else 8.5
    f_xs = 7 if is_a5 else 7.5

    eyebrow_style = ParagraphStyle(
        "ModEyebrow", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_xs, leading=f_xs + 3, textColor=theme_color, alignment=2
    )
    society_title_style = ParagraphStyle(
        "ModSocTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_title, leading=f_title + 3, textColor=slate_900
    )
    muted_style = ParagraphStyle(
        "ModMuted", parent=styles["Normal"], fontName="Helvetica", fontSize=f_sm, leading=f_sm + 3.5, textColor=slate_500
    )
    receipt_no_style = ParagraphStyle(
        "ModRecNo", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_lg, leading=f_lg + 3, textColor=slate_900, alignment=2
    )
    status_pill_style = ParagraphStyle(
        "ModStatusPill", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_xs, leading=f_xs + 2, textColor=status_fg, alignment=1
    )
    card_kicker_style = ParagraphStyle(
        "ModCardKicker", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_xs, leading=f_xs + 2, textColor=theme_color
    )
    card_title_style = ParagraphStyle(
        "ModCardTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_lg, leading=f_lg + 3, textColor=slate_900
    )
    meta_label_style = ParagraphStyle(
        "ModMetaLbl", parent=styles["Normal"], fontName="Helvetica", fontSize=f_sm, leading=f_sm + 3, textColor=slate_500
    )
    meta_val_style = ParagraphStyle(
        "ModMetaVal", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_sm, leading=f_sm + 3, textColor=slate_900, alignment=2
    )
    th_style = ParagraphStyle(
        "ModTH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_xs, leading=f_xs + 3, textColor=slate_500
    )
    th_right_style = ParagraphStyle(
        "ModTHRight", parent=th_style, alignment=2
    )
    td_style = ParagraphStyle(
        "ModTD", parent=styles["Normal"], fontName="Helvetica", fontSize=f_md, leading=f_md + 3.5, textColor=slate_900
    )
    td_muted_style = ParagraphStyle(
        "ModTDMuted", parent=td_style, fontSize=f_sm, textColor=slate_500
    )
    td_amount_style = ParagraphStyle(
        "ModTDAmount", parent=td_style, fontName="Helvetica-Bold", alignment=2
    )
    td_credit_style = ParagraphStyle(
        "ModTDCredit", parent=td_amount_style, textColor=colors.HexColor("#047857")
    )
    sum_lbl_style = ParagraphStyle(
        "ModSumLbl", parent=styles["Normal"], fontName="Helvetica", fontSize=f_sm, leading=f_sm + 3, textColor=slate_700
    )
    sum_val_style = ParagraphStyle(
        "ModSumVal", parent=sum_lbl_style, fontName="Helvetica-Bold", textColor=slate_900, alignment=2
    )
    total_lbl_style = ParagraphStyle(
        "ModTotalLbl", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_md, leading=f_md + 3, textColor=slate_900
    )
    total_val_style = ParagraphStyle(
        "ModTotalVal", parent=total_lbl_style, fontSize=f_lg, textColor=theme_color, alignment=2
    )
    words_style = ParagraphStyle(
        "ModWords", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_sm, leading=f_sm + 3.5, textColor=slate_900
    )
    sign_label_style = ParagraphStyle(
        "ModSignLbl", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_xs, leading=f_xs + 3, textColor=slate_700, alignment=1
    )
    void_err_style = ParagraphStyle(
        "ModVoidErr", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=f_sm, leading=f_sm + 3, textColor=colors.HexColor("#B91C1C")
    )

    # 1. Top sleek accent bar
    accent_bar = Table([[""]], colWidths=[usable_width], rowHeights=[4])
    accent_bar.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), theme_color),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.extend([accent_bar, Spacer(1, 8 if is_a5 else 14)])

    # 2. Modern Split Header (Logo + Society Details | Receipt No + Status Pill)
    logo_max = 34 if is_a5 else 46
    logo_img = _decode_data_url_to_rl_image(data.get("society_logo_data"), logo_max, logo_max)
    meta_lines = f"{_clean_pdf_text(society_address)}<br/>Reg. No.: {_clean_pdf_text(registration_no)}"
    if society_upi_id:
        meta_lines += f" &nbsp;|&nbsp; UPI: {_clean_pdf_text(society_upi_id)}"

    society_text_block = [
        Paragraph(_clean_pdf_text(society_name), society_title_style),
        Spacer(1, 2),
        Paragraph(meta_lines, muted_style),
    ]
    if logo_img:
        left_header = Table(
            [[logo_img, society_text_block]],
            colWidths=[logo_max + 10, (usable_width * 0.62) - (logo_max + 10)],
        )
        left_header.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
    else:
        left_header = society_text_block

    pill_table = Table([[Paragraph(_clean_pdf_text(status_label), status_pill_style)]], colWidths=[96 if is_a5 else 112])
    pill_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), status_bg),
        ("BOX", (0, 0), (-1, -1), 0.6, status_fg),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
    ]))
    right_header = Table(
        [
            [Paragraph("MAINTENANCE RECEIPT", eyebrow_style)],
            [Paragraph(_clean_pdf_text(data.get("receipt_number", "")), receipt_no_style)],
            [pill_table],
        ],
        colWidths=[usable_width * 0.38],
    )
    right_header.setStyle(TableStyle([
        ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))

    header_row = Table([[left_header, right_header]], colWidths=[usable_width * 0.62, usable_width * 0.38])
    header_row.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6 if is_a5 else 10),
        ("LINEBELOW", (0, 0), (-1, -1), 0.75, slate_200),
    ]))
    story.extend([header_row, Spacer(1, 8 if is_a5 else 12)])

    # 3. Clean Two-Column Billed To & Payment Details Strip
    clean_period = str(months_covered).split("| Remaining Due:")[0].strip() or "Maintenance"
    cov = data.get("coverage_summary") or {}
    billed_to_cell = [
        Paragraph("RECEIVED FROM", card_kicker_style),
        Spacer(1, 3),
        Paragraph(_clean_pdf_text(data.get("resident_name") or "N/A"), card_title_style),
        Spacer(1, 2),
        Paragraph(
            f"Flat <b>{_clean_pdf_text(data.get('flat_number', ''))}</b> &nbsp;•&nbsp; {_clean_pdf_text(occupancy)}",
            muted_style,
        ),
    ]
    if cov.get("paid_range_label") or cov.get("advance_range_label"):
        if cov.get("paid_range_label"):
            billed_to_cell.extend([
                Spacer(1, 2),
                Paragraph(
                    f"<font color='#047857'><b>Paid:</b></font> {_clean_pdf_text(cov['paid_range_label'])}",
                    muted_style,
                ),
            ])
        if cov.get("advance_range_label"):
            n_adv = int(cov.get("upcoming_advance_count") or 0)
            billed_to_cell.extend([
                Spacer(1, 1.5),
                Paragraph(
                    f"<font color='#0369A1'><b>Advance Paid:</b></font> {_clean_pdf_text(cov['advance_range_label'])} ({n_adv} Month{'s' if n_adv != 1 else ''})",
                    muted_style,
                ),
            ])
        if cov.get("paid_through_label") and int(cov.get("upcoming_advance_count") or 0) > 0:
            billed_to_cell.extend([
                Spacer(1, 1.5),
                Paragraph(
                    f"<b>Paid Through:</b> {_clean_pdf_text(cov['paid_through_label'])}",
                    muted_style,
                ),
            ])
    else:
        billed_to_cell.extend([
            Spacer(1, 2),
            Paragraph(f"Period: {_clean_pdf_text(clean_period)}", muted_style),
        ])

    pay_meta_rows = [
        [Paragraph("Receipt Date", meta_label_style), Paragraph(_clean_pdf_text(payment_date), meta_val_style)],
        [Paragraph("Payment Mode", meta_label_style), Paragraph(_clean_pdf_text(payment_mode), meta_val_style)],
        [Paragraph("Reference / UTR", meta_label_style), Paragraph(_clean_pdf_text(data.get("reference_no") or "—"), meta_val_style)],
    ]
    if collected_by:
        pay_meta_rows.append([
            Paragraph("Recorded By", meta_label_style),
            Paragraph(_clean_pdf_text(collected_by), meta_val_style),
        ])
    pay_meta_table = Table(pay_meta_rows, colWidths=[usable_width * 0.19, usable_width * 0.25])
    pay_meta_table.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 2),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
    ]))
    payment_details_cell = [
        Paragraph("PAYMENT DETAILS", card_kicker_style),
        Spacer(1, 3),
        pay_meta_table,
    ]

    info_strip = Table(
        [[billed_to_cell, payment_details_cell]],
        colWidths=[usable_width * 0.52, usable_width * 0.48],
    )
    info_strip.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), slate_50),
        ("BOX", (0, 0), (-1, -1), 0.6, slate_200),
        ("LINEBEFORE", (1, 0), (1, 0), 0.6, slate_200),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING", (0, 0), (-1, -1), 7 if is_a5 else 10),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7 if is_a5 else 10),
    ]))
    story.extend([info_strip, Spacer(1, 9 if is_a5 else 14)])

    # 4. Modern Borderless Particulars Table (Hairlines Only)
    line_items = data.get("line_items") or []
    waived_note = data.get("waived_note") or ""
    table_rows = [[
        Paragraph("#", th_style),
        Paragraph("PARTICULARS", th_style),
        Paragraph("PERIOD / NOTE", th_style),
        Paragraph("AMOUNT (Rs.)", th_right_style),
    ]]

    subtotal_val = 0.0
    discount_val = float(data.get("discount_amount") or 0.0)
    if line_items:
        for idx, item in enumerate(line_items, start=1):
            item_amt = float(item.get("amount") or 0.0)
            is_credit = bool(item.get("is_credit"))
            if is_credit:
                discount_val += abs(item_amt)
            else:
                subtotal_val += item_amt
            amt_text = f"- Rs. {abs(item_amt):,.2f}" if is_credit else f"Rs. {item_amt:,.2f}"
            table_rows.append([
                Paragraph(str(idx), td_muted_style),
                Paragraph(_clean_pdf_text(item.get("description") or ""), td_style),
                Paragraph(_clean_pdf_text(item.get("detail") or "—"), td_muted_style),
                Paragraph(amt_text, td_credit_style if is_credit else td_amount_style),
            ])
    else:
        subtotal_val = amount_paid
        table_rows.append([
            Paragraph("1", td_muted_style),
            Paragraph("Monthly Maintenance Charges", td_style),
            Paragraph(_clean_pdf_text(clean_period), td_muted_style),
            Paragraph(f"Rs. {amount_paid:,.2f}", td_amount_style),
        ])

    col_w = [26, usable_width - 236, 114, 96]
    particulars_table = Table(table_rows, colWidths=col_w)
    part_style = [
        ("BACKGROUND", (0, 0), (-1, 0), slate_50),
        ("LINEBELOW", (0, 0), (-1, 0), 1.2, theme_color),
        ("LINEBELOW", (0, 1), (-1, -1), 0.5, slate_200),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5 if is_a5 else 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5 if is_a5 else 7),
    ]
    particulars_table.setStyle(TableStyle(part_style))
    story.extend([particulars_table, Spacer(1, 8 if is_a5 else 12)])

    # 5. Two-Column Summary (Left: Amount in Words + Notes | Right: Totals)
    notes_stack = [
        Paragraph("AMOUNT IN WORDS", card_kicker_style),
        Spacer(1, 2),
        Paragraph(_clean_pdf_text(_amount_in_words(amount_paid)), words_style),
        Spacer(1, 6 if is_a5 else 8),
        Paragraph(_clean_pdf_text(footer_note), muted_style),
    ]
    if waived_note:
        notes_stack.extend([Spacer(1, 3), Paragraph(_clean_pdf_text(waived_note), td_credit_style)])
    if is_void and void_reason:
        notes_stack.extend([Spacer(1, 4), Paragraph(f"VOID REASON: {_clean_pdf_text(void_reason)}", void_err_style)])

    sum_rows = []
    if discount_val > 0:
        sum_rows.append([Paragraph("Subtotal", sum_lbl_style), Paragraph(f"Rs. {subtotal_val:,.2f}", sum_val_style)])
        sum_rows.append([Paragraph("Discount / Waived", sum_lbl_style), Paragraph(f"- Rs. {discount_val:,.2f}", td_credit_style)])

    total_row_idx = len(sum_rows)
    sum_rows.append([
        Paragraph("Total Amount Paid", total_lbl_style),
        Paragraph(f"Rs. {amount_paid:,.2f}", total_val_style),
    ])
    sum_rows.append([
        Paragraph("Remaining Pending Due", sum_lbl_style),
        Paragraph(f"Rs. {remaining_due:,.2f}", sum_val_style),
    ])
    sum_rows.append([
        Paragraph("Advance Credit Balance", sum_lbl_style),
        Paragraph(f"Rs. {advance_balance:,.2f}", sum_val_style),
    ])

    summary_table = Table(sum_rows, colWidths=[usable_width * 0.27, usable_width * 0.17])
    summary_table.setStyle(TableStyle([
        ("BACKGROUND", (0, total_row_idx), (-1, total_row_idx), tint_bg),
        ("LINEABOVE", (0, total_row_idx), (-1, total_row_idx), 1.0, theme_color),
        ("LINEBELOW", (0, total_row_idx), (-1, total_row_idx), 1.0, theme_color),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 4 if is_a5 else 5.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4 if is_a5 else 5.5),
    ]))

    summary_section = Table([[notes_stack, summary_table]], colWidths=[usable_width * 0.54, usable_width * 0.46])
    summary_section.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.extend([summary_section, Spacer(1, 10 if is_a5 else 18)])

    # 6. Digital Signature & Stamp OR Clean Automatic Digital Note
    sig_img = _decode_data_url_to_rl_image(data.get("signature_image_data"), 95 if is_a5 else 115, 34 if is_a5 else 44)
    stamp_img = _decode_data_url_to_rl_image(data.get("stamp_image_data"), 46 if is_a5 else 62, 46 if is_a5 else 62)

    if sig_img or stamp_img:
        visuals = []
        vis_widths = []
        if stamp_img:
            visuals.append(stamp_img)
            vis_widths.append(66 if is_a5 else 78)
        if sig_img:
            visuals.append(sig_img)
            vis_widths.append(110 if is_a5 else 128)
        auth_visuals = Table([visuals], colWidths=vis_widths)
        auth_visuals.setStyle(TableStyle([
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]))
        auth_block_w = sum(vis_widths)
        auth_block = Table(
            [
                [auth_visuals],
                [Paragraph(_clean_pdf_text(signatory_label), sign_label_style)],
            ],
            colWidths=[auth_block_w],
        )
        auth_block.setStyle(TableStyle([
            ("LINEABOVE", (0, 1), (0, 1), 0.75, colors.HexColor("#94A3B8")),
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("TOPPADDING", (0, 1), (0, 1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ]))
        footer_bar = Table(
            [
                [
                    Paragraph("Digitally authorized &amp; verified society receipt.", muted_style),
                    auth_block,
                ]
            ],
            colWidths=[usable_width - auth_block_w, auth_block_w],
        )
        footer_bar.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
            ("LINEABOVE", (0, 0), (-1, -1), 0.6, slate_200),
            ("TOPPADDING", (0, 0), (-1, -1), 8),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
        story.append(footer_bar)
    else:
        digital_notice = Table(
            [[Paragraph(
                "Digitally generated receipt. No physical signature or stamp is required.",
                ParagraphStyle("ModDigNote", parent=muted_style, alignment=1),
            )]],
            colWidths=[usable_width],
        )
        digital_notice.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), slate_50),
            ("BOX", (0, 0), (-1, -1), 0.6, slate_200),
            ("TOPPADDING", (0, 0), (-1, -1), 6 if is_a5 else 8),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 6 if is_a5 else 8),
        ]))
        story.append(digital_notice)

    def _draw_void_watermark(canvas, _doc):
        if not is_void:
            return
        canvas.saveState()
        page_w, page_h = active_pagesize
        canvas.translate(page_w / 2.0, page_h / 2.0)
        canvas.rotate(32)
        canvas.setFillColor(colors.Color(0.82, 0.12, 0.12, alpha=0.18))
        canvas.setFont("Helvetica-Bold", 48 if is_a5 else 60)
        canvas.drawCentredString(0, 0, "VOID / CANCELLED")
        canvas.restoreState()

    doc.build(
        [KeepInFrame(doc.width, doc.height, story, mode="shrink")],
        onFirstPage=_draw_void_watermark,
        onLaterPages=_draw_void_watermark,
    )
    return pdf_path


def _build_modern_header_flowables(
    usable_width: float,
    theme_color,
    society_name: str,
    society_address: str,
    registration_no: str,
    society_upi_id: str,
    logo_data: Optional[str],
    eyebrow_text: str,
    title_right_text: str,
    badge_text: Optional[str] = None,
    badge_bg=None,
    badge_fg=None,
) -> list:
    styles = getSampleStyleSheet()
    slate_900 = colors.HexColor("#0F172A")
    slate_500 = colors.HexColor("#64748B")
    slate_200 = colors.HexColor("#E2E8F0")

    accent_bar = Table([[""]], colWidths=[usable_width], rowHeights=[4])
    accent_bar.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), theme_color),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))

    logo_max = 42
    logo_img = _decode_data_url_to_rl_image(logo_data, logo_max, logo_max)
    meta_lines = f"{_clean_pdf_text(society_address)}<br/>Reg. No.: {_clean_pdf_text(registration_no)}"
    if society_upi_id:
        meta_lines += f" &nbsp;|&nbsp; UPI: {_clean_pdf_text(society_upi_id)}"

    soc_title_style = ParagraphStyle(
        "DocSocTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=16, leading=19, textColor=slate_900
    )
    muted_style = ParagraphStyle(
        "DocMuted", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, leading=11.5, textColor=slate_500
    )
    eyebrow_style = ParagraphStyle(
        "DocEyebrow", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.5, leading=10, textColor=theme_color, alignment=2
    )
    right_title_style = ParagraphStyle(
        "DocRightTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=12, leading=15, textColor=slate_900, alignment=2
    )

    society_text_block = [
        Paragraph(_clean_pdf_text(society_name), soc_title_style),
        Spacer(1, 2),
        Paragraph(meta_lines, muted_style),
    ]
    if logo_img:
        left_header = Table(
            [[logo_img, society_text_block]],
            colWidths=[logo_max + 10, (usable_width * 0.60) - (logo_max + 10)],
        )
        left_header.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
    else:
        left_header = society_text_block

    right_rows = [
        [Paragraph(_clean_pdf_text(eyebrow_text), eyebrow_style)],
        [Paragraph(_clean_pdf_text(title_right_text), right_title_style)],
    ]
    if badge_text:
        pill_fg = badge_fg or theme_color
        pill_bg = badge_bg or _tint_color(theme_color, 0.90)
        pill_style = ParagraphStyle(
            "DocPill", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.5, leading=9.5, textColor=pill_fg, alignment=1
        )
        pill_tbl = Table([[Paragraph(_clean_pdf_text(badge_text), pill_style)]], colWidths=[122])
        pill_tbl.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, -1), pill_bg),
            ("BOX", (0, 0), (-1, -1), 0.6, pill_fg),
            ("TOPPADDING", (0, 0), (-1, -1), 2.5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
            ("LEFTPADDING", (0, 0), (-1, -1), 6),
            ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ]))
        right_rows.append([pill_tbl])

    right_header = Table(right_rows, colWidths=[usable_width * 0.40])
    right_header.setStyle(TableStyle([
        ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))

    header_row = Table([[left_header, right_header]], colWidths=[usable_width * 0.60, usable_width * 0.40])
    header_row.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
        ("LINEBELOW", (0, 0), (-1, -1), 0.75, slate_200),
    ]))
    return [accent_bar, Spacer(1, 10), header_row, Spacer(1, 10)]


def _build_document_signatory_flowable(
    usable_width: float,
    note_text: str,
    signatory_label: str,
    signature_data: Optional[str],
    stamp_data: Optional[str],
    digital_fallback_text: str,
):
    styles = getSampleStyleSheet()
    slate_50 = colors.HexColor("#F8FAFC")
    slate_200 = colors.HexColor("#E2E8F0")
    slate_500 = colors.HexColor("#64748B")
    slate_700 = colors.HexColor("#334155")

    muted_style = ParagraphStyle(
        "DocSignMuted", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=11, textColor=slate_500
    )
    sign_lbl_style = ParagraphStyle(
        "DocSignLbl", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, leading=10.5, textColor=slate_700, alignment=1
    )

    sig_img = _decode_data_url_to_rl_image(signature_data, 120, 38)
    stamp_img = _decode_data_url_to_rl_image(stamp_data, 56, 46)

    if sig_img or stamp_img:
        visuals = [img for img in (stamp_img, sig_img) if img is not None]
        if len(visuals) == 2:
            vis_tbl = Table([visuals], colWidths=[66, 128])
            vis_tbl.setStyle(TableStyle([
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
                ("LEFTPADDING", (0, 0), (-1, -1), 2),
                ("RIGHTPADDING", (0, 0), (-1, -1), 2),
                ("TOPPADDING", (0, 0), (-1, -1), 0),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]))
            sig_cell_items = [vis_tbl]
        else:
            sig_cell_items = [visuals[0], Spacer(1, 3)]

        sig_box = Table(
            [[sig_cell_items], [Paragraph(_clean_pdf_text(signatory_label), sign_lbl_style)]],
            colWidths=[200],
        )
        sig_box.setStyle(TableStyle([
            ("ALIGN", (0, 0), (-1, -1), "CENTER"),
            ("LINEABOVE", (0, 1), (0, 1), 0.75, slate_200),
            ("TOPPADDING", (0, 1), (0, 1), 4),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
        footer_bar = Table(
            [[Paragraph(_clean_pdf_text(note_text), muted_style), sig_box]],
            colWidths=[usable_width - 208, 208],
        )
        footer_bar.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
            ("ALIGN", (1, 0), (1, 0), "RIGHT"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 0),
            ("TOPPADDING", (0, 0), (-1, -1), 0),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
        ]))
        return footer_bar

    digital_notice = Table(
        [[Paragraph(
            _clean_pdf_text(digital_fallback_text),
            ParagraphStyle("DocDigNote", parent=muted_style, alignment=1),
        )]],
        colWidths=[usable_width],
    )
    digital_notice.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), slate_50),
        ("BOX", (0, 0), (-1, -1), 0.6, slate_200),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    return digital_notice


def generate_defaulters_pdf(defaulters: list, society_info: dict) -> str:
    """
    Generates a modern, print-friendly A4 Notice listing all pending dues & defaulters.
    """
    output_dir = os.path.join(os.path.dirname(__file__), "..", "storage", "reports")
    os.makedirs(output_dir, exist_ok=True)
    pdf_path = os.path.join(output_dir, "defaulters_notice.pdf")

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=A4,
        rightMargin=28,
        leftMargin=28,
        topMargin=24,
        bottomMargin=24,
    )
    story = []
    styles = getSampleStyleSheet()
    usable_width = doc.width

    theme_color = _safe_theme_color(society_info.get("receipt_theme_color"))
    notice_accent = colors.HexColor("#B91C1C")
    slate_900 = colors.HexColor("#0F172A")
    slate_700 = colors.HexColor("#334155")
    slate_500 = colors.HexColor("#64748B")
    slate_200 = colors.HexColor("#E2E8F0")
    slate_50 = colors.HexColor("#F8FAFC")
    rose_50 = colors.HexColor("#FEF2F2")

    society_name = society_info.get("society_name") or "Rudraksh Society"
    society_address = society_info.get("society_address") or "Ambawadi, Ahmedabad"
    registration_no = society_info.get("registration_no") or "REG/2026/001"
    society_upi_id = society_info.get("society_upi_id") or ""
    signatory_label = society_info.get("authorized_signatory_label") or "Chairman / Secretary / Treasurer"
    generated_str = datetime.now().strftime("%d-%m-%Y")

    story.extend(_build_modern_header_flowables(
        usable_width=usable_width,
        theme_color=theme_color,
        society_name=society_name,
        society_address=society_address,
        registration_no=registration_no,
        society_upi_id=society_upi_id,
        logo_data=society_info.get("society_logo_data"),
        eyebrow_text="OFFICIAL SOCIETY NOTICE",
        title_right_text="PENDING DUES NOTICE",
        badge_text=f"AS ON {generated_str}",
        badge_bg=rose_50,
        badge_fg=notice_accent,
    ))

    total_defaulter_sum = sum(float(d.get("total_due", 0.0)) for d in defaulters)
    total_late_sum = sum(float(d.get("late_fee_due", 0.0)) for d in defaulters)

    kicker_style = ParagraphStyle(
        "DefKicker", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7, leading=9.5, textColor=slate_500
    )
    kpi_val_style = ParagraphStyle(
        "DefKpiVal", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=12, leading=15, textColor=slate_900
    )
    kpi_rose_style = ParagraphStyle(
        "DefKpiRose", parent=kpi_val_style, textColor=notice_accent
    )
    kpi_sub_style = ParagraphStyle(
        "DefKpiSub", parent=styles["Normal"], fontName="Helvetica", fontSize=7.5, leading=10, textColor=slate_500
    )

    upi_display = society_upi_id if society_upi_id else "Society Office (Cash / Cheque / UPI)"
    summary_strip = Table(
        [[
            [
                Paragraph("OVERDUE FLATS", kicker_style),
                Spacer(1, 2),
                Paragraph(f"{len(defaulters)} Flats", kpi_val_style),
                Paragraph("With pending dues", kpi_sub_style),
            ],
            [
                Paragraph("TOTAL OUTSTANDING DUES", kicker_style),
                Spacer(1, 2),
                Paragraph(f"Rs. {total_defaulter_sum:,.2f}", kpi_rose_style),
                Paragraph(
                    f"Includes Rs. {total_late_sum:,.2f} late fees" if total_late_sum > 0 else "Maintenance charges",
                    kpi_sub_style,
                ),
            ],
            [
                Paragraph("ONLINE PAYMENT (UPI)", kicker_style),
                Spacer(1, 2),
                Paragraph(_clean_pdf_text(upi_display), ParagraphStyle(
                    "DefUpi", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, leading=12, textColor=slate_900
                )),
                Paragraph("Share UTR on WhatsApp after transfer", kpi_sub_style),
            ],
        ]],
        colWidths=[usable_width * 0.25, usable_width * 0.37, usable_width * 0.38],
    )
    summary_strip.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), slate_50),
        ("BOX", (0, 0), (-1, -1), 0.6, slate_200),
        ("LINEBEFORE", (1, 0), (1, 0), 0.6, slate_200),
        ("LINEBEFORE", (2, 0), (2, 0), 0.6, slate_200),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    story.extend([summary_strip, Spacer(1, 10)])

    th_style = ParagraphStyle(
        "DefModTH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.5, leading=10, textColor=slate_500
    )
    th_right = ParagraphStyle("DefModTHRight", parent=th_style, alignment=2)
    td_style = ParagraphStyle(
        "DefModTD", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, leading=11, textColor=slate_900
    )
    td_muted = ParagraphStyle("DefModTDMuted", parent=td_style, fontSize=7.5, textColor=slate_500)
    td_bold = ParagraphStyle("DefModTDBold", parent=td_style, fontName="Helvetica-Bold")
    td_due = ParagraphStyle("DefModTDDue", parent=td_bold, textColor=notice_accent, alignment=2)

    table_data = [[
        Paragraph("#", th_style),
        Paragraph("FLAT NO.", th_style),
        Paragraph("RESIDENT / OWNER", th_style),
        Paragraph("WHATSAPP", th_style),
        Paragraph("OVERDUE PERIOD", th_style),
        Paragraph("PENDING DUE", th_right),
    ]]

    for idx, d in enumerate(defaulters, start=1):
        total_due = float(d.get("total_due", 0.0))
        late_due = float(d.get("late_fee_due", 0.0))
        months_cnt = int(d.get("overdue_months_count", 0))
        months_lbl = d.get("overdue_months_labels") or ""
        period_html = f"<b>{months_cnt} month(s)</b>"
        if months_lbl:
            period_html += f"<br/><font size='7' color='#64748B'>{_clean_pdf_text(months_lbl)}</font>"
        if late_due > 0:
            period_html += f"<br/><font size='7' color='#B91C1C'>incl. Rs. {late_due:,.0f} late fee</font>"

        table_data.append([
            Paragraph(str(idx), td_muted),
            Paragraph(f"<b>Flat {_clean_pdf_text(d.get('flat_number', ''))}</b>", td_style),
            Paragraph(_clean_pdf_text(d.get("resident_name") or "N/A"), td_style),
            Paragraph(_clean_pdf_text(d.get("whatsapp_number") or "—"), td_muted),
            Paragraph(period_html, td_style),
            Paragraph(f"Rs. {total_due:,.2f}", td_due),
        ])

    if not defaulters:
        table_data.append([
            Paragraph("1", td_muted),
            Paragraph("All Clear", td_bold),
            Paragraph("No overdue maintenance dues across society flats.", td_muted),
            Paragraph("—", td_muted),
            Paragraph("—", td_muted),
            Paragraph("Rs. 0.00", td_due),
        ])

    table_data.append([
        Paragraph("", td_style),
        Paragraph("<b>GRAND TOTAL</b>", td_bold),
        Paragraph(f"{len(defaulters)} Overdue Flat(s)", td_muted),
        Paragraph("", td_style),
        Paragraph(f"Late Fees: Rs. {total_late_sum:,.2f}" if total_late_sum > 0 else "", td_muted),
        Paragraph(f"Rs. {total_defaulter_sum:,.2f}", td_due),
    ])

    t = Table(
        table_data,
        colWidths=[24, 66, usable_width - 374, 86, 110, 88],
        repeatRows=1,
    )
    tint_bg = _tint_color(theme_color, 0.91)
    t_style = [
        ("BACKGROUND", (0, 0), (-1, 0), slate_50),
        ("LINEBELOW", (0, 0), (-1, 0), 1.4, theme_color),
        ("LINEBELOW", (0, 1), (-1, -2), 0.45, slate_200),
        ("BACKGROUND", (0, -1), (-1, -1), tint_bg),
        ("LINEABOVE", (0, -1), (-1, -1), 0.9, theme_color),
        ("LINEBELOW", (0, -1), (-1, -1), 0.9, theme_color),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING", (0, 0), (-1, -1), 5.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5.5),
    ]
    for r_idx in range(1, len(table_data) - 1):
        if r_idx % 2 == 0:
            t_style.append(("BACKGROUND", (0, r_idx), (-1, r_idx), slate_50))
    t.setStyle(TableStyle(t_style))
    story.extend([t, Spacer(1, 14)])

    note_text = (
        "Members are requested to clear overdue maintenance charges promptly to avoid additional late fees "
        "and service disruptions. Contact the Managing Committee for queries or payment confirmation."
    )
    story.append(_build_document_signatory_flowable(
        usable_width=usable_width,
        note_text=note_text,
        signatory_label=signatory_label,
        signature_data=society_info.get("signature_image_data"),
        stamp_data=society_info.get("stamp_image_data"),
        digital_fallback_text="Notice generated from society maintenance ledger. Contact the Managing Committee for assistance.",
    ))

    doc.build(story)
    return pdf_path


def generate_flat_statement_pdf(data: dict) -> str:
    """
    Generates a modern, print-friendly A4 annual maintenance passbook PDF (Apr-Mar) for a single flat.
    """
    safe_flat = str(data.get("flat_number", "flat")).replace("/", "_").replace("\\", "_")
    safe_fy = str(data.get("financial_year", "FY")).replace("/", "_").replace("\\", "_")
    output_dir = os.path.join(os.path.dirname(__file__), "..", "storage", "reports")
    os.makedirs(output_dir, exist_ok=True)
    pdf_path = os.path.join(output_dir, f"statement_{safe_flat}_{safe_fy}.pdf")

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=A4,
        rightMargin=28,
        leftMargin=28,
        topMargin=22,
        bottomMargin=22,
    )
    story = []
    styles = getSampleStyleSheet()
    usable_width = doc.width

    theme_color = _safe_theme_color(data.get("receipt_theme_color"))
    tint_bg = _tint_color(theme_color, 0.91)
    slate_900 = colors.HexColor("#0F172A")
    slate_700 = colors.HexColor("#334155")
    slate_500 = colors.HexColor("#64748B")
    slate_200 = colors.HexColor("#E2E8F0")
    slate_50 = colors.HexColor("#F8FAFC")

    society_name = data.get("society_name") or "Rudraksh Society"
    society_address = data.get("society_address") or "Ambawadi, Ahmedabad"
    registration_no = data.get("registration_no") or "REG/2026/001"
    society_upi_id = data.get("society_upi_id") or ""
    signatory_label = data.get("authorized_signatory_label") or "Authorized Signatory"
    fy_label = data.get("financial_year") or ""

    story.extend(_build_modern_header_flowables(
        usable_width=usable_width,
        theme_color=theme_color,
        society_name=society_name,
        society_address=society_address,
        registration_no=registration_no,
        society_upi_id=society_upi_id,
        logo_data=data.get("society_logo_data"),
        eyebrow_text="ANNUAL MAINTENANCE PASSBOOK",
        title_right_text=f"FY {fy_label}",
        badge_text=f"FLAT {data.get('flat_number', '')}",
        badge_bg=tint_bg,
        badge_fg=theme_color,
    ))

    occupancy_label = {
        "SELF_OCCUPIED": "Self-Occupied",
        "RENTED": "Rented",
        "VACANT": "Vacant",
    }.get(str(data.get("occupancy_status") or "").upper(), str(data.get("occupancy_status") or "N/A"))

    card_kicker = ParagraphStyle(
        "StmtKicker", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7, leading=9.5, textColor=theme_color
    )
    card_title = ParagraphStyle(
        "StmtCardTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=slate_900
    )
    lbl_style = ParagraphStyle(
        "StmtModLbl", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10.5, textColor=slate_500
    )
    val_style = ParagraphStyle(
        "StmtModVal", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, leading=10.5, textColor=slate_900, alignment=2
    )
    muted_style = ParagraphStyle(
        "StmtModMuted", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=11, textColor=slate_500
    )
    section_style = ParagraphStyle(
        "StmtModSection", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, leading=13, textColor=slate_900
    )
    th_style = ParagraphStyle(
        "StmtModTH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=7.5, leading=9.5, textColor=slate_500
    )
    th_right = ParagraphStyle("StmtModTHRight", parent=th_style, alignment=2)
    td_style = ParagraphStyle(
        "StmtModTD", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=10.5, textColor=slate_900
    )
    td_right = ParagraphStyle("StmtModTDRight", parent=td_style, alignment=2)
    td_muted = ParagraphStyle("StmtModTDMuted", parent=td_style, textColor=slate_500)

    owner_display = data.get("owner_name") or "N/A"
    tenant_name = data.get("tenant_name")
    member_sub = f"Flat <b>{_clean_pdf_text(data.get('flat_number', ''))}</b> &nbsp;•&nbsp; {_clean_pdf_text(occupancy_label)}"
    if tenant_name:
        member_sub += f"<br/>Tenant: {_clean_pdf_text(tenant_name)}"

    left_member_cell = [
        Paragraph("MEMBER &amp; FLAT PROFILE", card_kicker),
        Spacer(1, 2),
        Paragraph(_clean_pdf_text(owner_display), card_title),
        Spacer(1, 2),
        Paragraph(member_sub, muted_style),
    ]
    meta_rows = Table(
        [
            [Paragraph("Financial Year", lbl_style), Paragraph(f"FY {_clean_pdf_text(fy_label)}", val_style)],
            [Paragraph("Opening Balance (Prior FY)", lbl_style), Paragraph(f"Rs. {float(data.get('opening_balance', 0.0)):,.2f}", val_style)],
            [Paragraph("Statement Date", lbl_style), Paragraph(_format_display_date(datetime.now().strftime("%Y-%m-%d")), val_style)],
        ],
        colWidths=[usable_width * 0.25, usable_width * 0.20],
    )
    meta_rows.setStyle(TableStyle([
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 1.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.5),
    ]))
    right_meta_cell = [
        Paragraph("STATEMENT DETAILS", card_kicker),
        Spacer(1, 2),
        meta_rows,
    ]
    info_strip = Table([[left_member_cell, right_meta_cell]], colWidths=[usable_width * 0.51, usable_width * 0.49])
    info_strip.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), slate_50),
        ("BOX", (0, 0), (-1, -1), 0.6, slate_200),
        ("LINEBEFORE", (1, 0), (1, 0), 0.6, slate_200),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 7),
    ]))
    story.extend([info_strip, Spacer(1, 10)])

    story.append(Paragraph("Monthly Maintenance Ledger (April – March)", section_style))
    story.append(Spacer(1, 4))

    bill_rows = [[
        Paragraph("MONTH", th_style),
        Paragraph("CHARGE", th_right),
        Paragraph("LATE FEE", th_right),
        Paragraph("TOTAL", th_right),
        Paragraph("PAID", th_right),
        Paragraph("STATUS", th_style),
        Paragraph("PAID DATE", th_style),
        Paragraph("RECEIPT NO.", th_style),
    ]]
    status_color_map = {
        "PAID": ("PAID", "#047857"),
        "ADVANCE_PAID": ("ADVANCE PAID", "#0369A1"),
        "PARTIAL": ("PARTIAL", "#B45309"),
        "UNPAID": ("UNPAID", "#B91C1C"),
        "OPENING_BALANCE": ("OPENING DUE", "#B91C1C"),
        "UPCOMING": ("UPCOMING", "#64748B"),
        "NO BILL": ("NO BILL", "#64748B"),
    }
    for row in data.get("monthly_rows", []):
        raw_st = str(row.get("status") or "NO BILL").upper()
        st_lbl, st_hex = status_color_map.get(raw_st, (raw_st, "#334155"))
        st_para = Paragraph(
            f"<font color='{st_hex}'><b>{_clean_pdf_text(st_lbl)}</b></font>",
            ParagraphStyle("StmtSt", parent=td_style, fontSize=7.5),
        )
        bill_rows.append([
            Paragraph(f"<b>{_clean_pdf_text(row.get('month_label', ''))}</b>", td_style),
            Paragraph(f"Rs. {float(row.get('base_amount', 0.0)):,.2f}", td_right),
            Paragraph(f"Rs. {float(row.get('late_fee', 0.0)):,.2f}" if float(row.get("late_fee", 0.0)) > 0 else "—", td_right),
            Paragraph(f"<b>Rs. {float(row.get('total_payable', 0.0)):,.2f}</b>", td_right),
            Paragraph(f"Rs. {float(row.get('amount_paid', 0.0)):,.2f}", td_right),
            st_para,
            Paragraph(_clean_pdf_text(_format_display_date(row.get("paid_date")) if row.get("paid_date") else "—"), td_muted),
            Paragraph(_clean_pdf_text(row.get("receipt_number") or "—"), td_muted),
        ])

    bills_table = Table(bill_rows, colWidths=[56, 56, 52, 58, 56, 74, 62, usable_width - 414])
    b_style = [
        ("BACKGROUND", (0, 0), (-1, 0), slate_50),
        ("LINEBELOW", (0, 0), (-1, 0), 1.3, theme_color),
        ("LINEBELOW", (0, 1), (-1, -1), 0.4, slate_200),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4.5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4.5),
        ("TOPPADDING", (0, 0), (-1, -1), 3.8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.8),
    ]
    for idx in range(1, len(bill_rows)):
        if idx % 2 == 0:
            b_style.append(("BACKGROUND", (0, idx), (-1, idx), slate_50))
    bills_table.setStyle(TableStyle(b_style))
    story.extend([bills_table, Spacer(1, 10)])

    story.append(Paragraph("Payment Receipts Recorded in Financial Year", section_style))
    story.append(Spacer(1, 4))

    payment_rows = [[
        Paragraph("RECEIPT NO.", th_style),
        Paragraph("DATE", th_style),
        Paragraph("MODE", th_style),
        Paragraph("REFERENCE / DETAILS", th_style),
        Paragraph("AMOUNT", th_right),
        Paragraph("STATUS", th_style),
    ]]
    for p in data.get("payments", []):
        is_void_p = bool(p.get("is_void"))
        mode_u = str(p.get("payment_mode") or "").upper()
        chq_u = str(p.get("cheque_status") or "CLEARED").upper()
        settle_u = str(p.get("settlement_status") or "PAID").upper()
        adv_rem = float(p.get("advance_remaining") or 0.0)
        cov = p.get("coverage_summary") or {}

        if is_void_p:
            p_status_html = "<font color='#B91C1C'><b>VOID</b></font>"
        elif mode_u == "CHEQUE" and chq_u == "BOUNCED":
            p_status_html = "<font color='#B91C1C'><b>BOUNCED</b></font>"
        elif mode_u == "CHEQUE" and chq_u == "PENDING":
            p_status_html = "<font color='#B45309'><b>PENDING</b></font>"
        elif settle_u == "ADVANCE" or adv_rem > 0.001:
            p_status_html = "<font color='#0369A1'><b>ADVANCE</b></font>"
        else:
            p_status_html = "<font color='#047857'><b>PAID</b></font>"

        ref_note = str(p.get("reference_no") or "—")
        if cov.get("paid_through_label") and int(cov.get("upcoming_advance_count") or 0) > 0:
            ref_note += f" (Till {cov['paid_through_label']})"

        payment_rows.append([
            Paragraph(f"<b>{_clean_pdf_text(p.get('receipt_number', ''))}</b>", td_style),
            Paragraph(_clean_pdf_text(_format_display_date(p.get("payment_date"))), td_muted),
            Paragraph(_clean_pdf_text(p.get("payment_mode", "")), td_style),
            Paragraph(_clean_pdf_text(ref_note), td_muted),
            Paragraph(f"<b>Rs. {float(p.get('amount_received', 0.0)):,.2f}</b>", td_right),
            Paragraph(p_status_html, ParagraphStyle("StmtPSt", parent=td_style, fontSize=7.5)),
        ])
    if len(payment_rows) == 1:
        payment_rows.append([
            Paragraph("No payments recorded in this financial year.", td_muted), "", "", "", "", ""
        ])

    pay_table = Table(payment_rows, colWidths=[98, 60, 48, usable_width - 344, 72, 66])
    pay_style = [
        ("BACKGROUND", (0, 0), (-1, 0), slate_50),
        ("LINEBELOW", (0, 0), (-1, 0), 1.3, theme_color),
        ("LINEBELOW", (0, 1), (-1, -1), 0.4, slate_200),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]
    if not data.get("payments"):
        pay_style.append(("SPAN", (0, 1), (-1, 1)))
    pay_table.setStyle(TableStyle(pay_style))
    story.extend([pay_table, Spacer(1, 10)])

    closing_due = float(data.get("closing_pending_due", 0.0))
    closing_adv = float(data.get("closing_advance_credit", 0.0))
    due_color = "#B91C1C" if closing_due > 0 else "#047857"
    adv_color = "#0369A1" if closing_adv > 0 else "#334155"

    summary_table = Table(
        [[
            [
                Paragraph("TOTAL BILLED (FY)", card_kicker),
                Spacer(1, 2),
                Paragraph(f"<b>Rs. {float(data.get('total_billed_fy', 0.0)):,.2f}</b>", ParagraphStyle(
                    "SumBilled", parent=td_style, fontSize=10
                )),
            ],
            [
                Paragraph("TOTAL PAID (FY)", card_kicker),
                Spacer(1, 2),
                Paragraph(f"<b>Rs. {float(data.get('total_paid_fy', 0.0)):,.2f}</b>", ParagraphStyle(
                    "SumPaid", parent=td_style, fontSize=10, textColor=colors.HexColor("#047857")
                )),
            ],
            [
                Paragraph("CLOSING PENDING DUE", card_kicker),
                Spacer(1, 2),
                Paragraph(f"<font color='{due_color}'><b>Rs. {closing_due:,.2f}</b></font>", ParagraphStyle(
                    "SumDue", parent=td_style, fontSize=10
                )),
            ],
            [
                Paragraph("CLOSING ADVANCE CREDIT", card_kicker),
                Spacer(1, 2),
                Paragraph(f"<font color='{adv_color}'><b>Rs. {closing_adv:,.2f}</b></font>", ParagraphStyle(
                    "SumAdv", parent=td_style, fontSize=10
                )),
            ],
        ]],
        colWidths=[usable_width * 0.24, usable_width * 0.24, usable_width * 0.26, usable_width * 0.26],
    )
    summary_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), tint_bg),
        ("BOX", (0, 0), (-1, -1), 0.75, theme_color),
        ("LINEBEFORE", (1, 0), (1, 0), 0.5, slate_200),
        ("LINEBEFORE", (2, 0), (2, 0), 0.5, slate_200),
        ("LINEBEFORE", (3, 0), (3, 0), 0.5, slate_200),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.extend([summary_table, Spacer(1, 10)])

    story.append(_build_document_signatory_flowable(
        usable_width=usable_width,
        note_text="Annual maintenance passbook statement generated from verified society ledger records.",
        signatory_label=signatory_label,
        signature_data=data.get("signature_image_data"),
        stamp_data=data.get("stamp_image_data"),
        digital_fallback_text="Digitally generated annual statement. No physical signature or stamp is required.",
    ))

    doc.build([KeepInFrame(doc.width, doc.height, story, mode="shrink")])
    return pdf_path


def generate_expense_voucher_pdf(data: dict) -> str:
    """
    Generates a single-page A5 landscape Payment Voucher PDF for a society expense.
    """
    safe_voucher = str(data.get("voucher_number", "voucher")).replace("/", "_").replace("\\", "_")
    output_dir = os.path.join(os.path.dirname(__file__), "..", "storage", "expenses")
    os.makedirs(output_dir, exist_ok=True)
    pdf_path = os.path.join(output_dir, f"voucher_{safe_voucher}.pdf")

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=landscape(A5),
        rightMargin=24,
        leftMargin=24,
        topMargin=18,
        bottomMargin=18,
    )
    story = []
    styles = getSampleStyleSheet()
    usable_width = doc.width
    theme_color = _safe_theme_color(data.get("receipt_theme_color"))

    title_style = ParagraphStyle(
        "VoucherTitle", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=16, leading=19, textColor=colors.white
    )
    meta_style = ParagraphStyle(
        "VoucherMeta", parent=styles["Normal"], fontName="Helvetica", fontSize=8, leading=11, textColor=colors.white
    )
    badge_style = ParagraphStyle(
        "VoucherBadge", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9.5, leading=12, alignment=1, textColor=colors.white
    )
    label_style = ParagraphStyle(
        "VoucherLabel", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=colors.HexColor("#475569")
    )
    value_style = ParagraphStyle(
        "VoucherValue", parent=styles["Normal"], fontName="Helvetica", fontSize=8.5, leading=11, textColor=colors.HexColor("#0F172A")
    )
    th_style = ParagraphStyle(
        "VoucherTH", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=8, leading=10, textColor=colors.white
    )
    sign_style = ParagraphStyle(
        "VoucherSign", parent=label_style, alignment=1, textColor=colors.HexColor("#334155")
    )

    society_name = data.get("society_name") or "Rudraksh Society"
    society_address = data.get("society_address") or "Ambawadi, Ahmedabad"
    registration_no = data.get("registration_no") or "REG/2026/001"
    amount = float(data.get("amount", 0.0))

    header = Table(
        [[
            [
                Paragraph(_clean_pdf_text(str(society_name).upper()), title_style),
                Paragraph(
                    f"{_clean_pdf_text(society_address)}<br/>Registration No.: {_clean_pdf_text(registration_no)}",
                    meta_style,
                ),
            ],
            Paragraph("EXPENSE PAYMENT<br/>VOUCHER", badge_style),
        ]],
        colWidths=[usable_width - 140, 140],
    )
    header.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), theme_color),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (1, 0), (1, 0), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
        ("LINEBEFORE", (1, 0), (1, 0), 0.8, colors.white),
    ]))
    story.extend([header, Spacer(1, 10)])

    meta_table = Table(
        [
            [
                Paragraph("<b>Voucher No.:</b>", label_style),
                Paragraph(_clean_pdf_text(data.get("voucher_number", "")), value_style),
                Paragraph("<b>Expense Date:</b>", label_style),
                Paragraph(_clean_pdf_text(_format_display_date(data.get("expense_date"))), value_style),
            ],
            [
                Paragraph("<b>Paid To (Vendor):</b>", label_style),
                Paragraph(_clean_pdf_text(data.get("vendor_name") or "N/A"), value_style),
                Paragraph("<b>Payment Mode:</b>", label_style),
                Paragraph(_clean_pdf_text(data.get("payment_mode") or "CASH"), value_style),
            ],
            [
                Paragraph("<b>Category:</b>", label_style),
                Paragraph(_clean_pdf_text(data.get("category") or "N/A"), value_style),
                Paragraph("<b>Reference / FY:</b>", label_style),
                Paragraph(
                    f"{_clean_pdf_text(data.get('reference_no') or '—')} ({_clean_pdf_text(data.get('financial_year') or 'N/A')})",
                    value_style,
                ),
            ],
        ],
        colWidths=[92, usable_width / 2 - 92, 85, usable_width / 2 - 85],
    )
    meta_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
        ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#CBD5E1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.extend([meta_table, Spacer(1, 10)])

    details_table = Table(
        [
            [Paragraph("Sr.", th_style), Paragraph("Particulars / Description", th_style), Paragraph("Amount (Rs.)", th_style)],
            [
                Paragraph("1", value_style),
                Paragraph(_clean_pdf_text(data.get("description") or data.get("category") or "Society Expense"), value_style),
                Paragraph(f"<b>Rs. {amount:,.2f}</b>", value_style),
            ],
        ],
        colWidths=[36, usable_width - 148, 112],
    )
    details_table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), theme_color),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("ALIGN", (2, 1), (2, -1), "RIGHT"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.extend([details_table, Spacer(1, 8)])

    story.append(Paragraph(
        f"<b>Amount in Words:</b> {_clean_pdf_text(_amount_in_words(amount))}",
        value_style,
    ))
    story.append(Spacer(1, 14))

    sig_col = usable_width / 3.0
    sig_table = Table(
        [
            [
                Paragraph(f"Prepared By<br/><br/>{_clean_pdf_text(data.get('created_by') or 'Committee')}", sign_style),
                Paragraph("Approved By<br/><br/>Treasurer / Chairman", sign_style),
                Paragraph("Receiver Signature<br/><br/>(Vendor / Payee)", sign_style),
            ]
        ],
        colWidths=[sig_col, sig_col, sig_col],
    )
    sig_table.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.7, colors.HexColor("#94A3B8")),
        ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
    ]))
    story.append(sig_table)

    doc.build([KeepInFrame(doc.width, doc.height, story, mode="shrink")])
    return pdf_path