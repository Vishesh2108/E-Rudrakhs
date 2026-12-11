import os
from datetime import datetime
from xml.sax.saxutils import escape
from reportlab.lib.pagesizes import A5, A4, landscape
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, KeepInFrame
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle


def _clean_pdf_text(value) -> str:
    return escape(str(value if value is not None else "").replace(chr(0x20B9), "Rs. "))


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
    Generates a PDF receipt and returns the file path.
    Data dictionary expected keys:
      society_name, society_address, registration_no, receipt_theme_color, receipt_footer_note,
      receipt_number, payment_date, flat_number, resident_name, occupancy_type,
      months_covered, payment_mode, reference_no, amount_paid, remaining_due, advance_balance
    """
    safe_receipt_number = data["receipt_number"].replace("/", "_").replace("\\", "_")
    output_dir = os.path.join(os.path.dirname(__file__), "..", "storage", "receipts")
    os.makedirs(output_dir, exist_ok=True)
    pdf_path = os.path.join(output_dir, f"{safe_receipt_number}.pdf")

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=landscape(A5),
        rightMargin=24,
        leftMargin=24,
        topMargin=18,
        bottomMargin=18
    )
    story = []
    styles = getSampleStyleSheet()
    usable_width = doc.width

    theme_hex = data.get("receipt_theme_color") or "#02AFF8"
    try:
        theme_color = colors.HexColor(theme_hex)
    except Exception:
        theme_color = colors.HexColor("#02AFF8")

    society_name = data.get("society_name") or "Rudraksh Society"
    society_address = data.get("society_address") or "Ambawadi, Ahmedabad"
    registration_no = data.get("registration_no") or "REG/2026/001"
    footer_note = data.get("receipt_footer_note") or "Thank you for timely maintenance payment."
    payment_date = datetime.strptime(str(data.get("payment_date", ""))[:10], "%Y-%m-%d").strftime("%d-%m-%Y")
    amount_paid = float(data.get("amount_paid", 0.0))
    remaining_due = float(data.get("remaining_due", 0.0))
    advance_balance = float(data.get("advance_balance", 0.0))
    months_covered = data.get("months_covered") or "N/A"
    occupancy = str(data.get("occupancy_status") or data.get("occupancy_type") or "").upper()
    occupancy = {
        "SELF_OCCUPIED": "Self-Occupied",
        "SELF-OCCUPIED": "Self-Occupied",
        "RENTED": "Rented",
    }.get(occupancy, str(data.get("occupancy_status") or data.get("occupancy_type") or "N/A"))
    payment_mode = str(data.get("payment_mode") or "N/A").replace("_", " ").title()

    title_style = ParagraphStyle(
        "ReceiptSocietyName",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=17,
        leading=20,
        textColor=colors.white,
    )
    header_meta_style = ParagraphStyle(
        "ReceiptHeaderMeta",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8,
        leading=11,
        textColor=colors.white,
    )
    badge_style = ParagraphStyle(
        "ReceiptBadge",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=9,
        leading=12,
        alignment=1,
        textColor=colors.white,
    )
    section_style = ParagraphStyle(
        "ReceiptSection",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=10,
        leading=13,
        textColor=colors.HexColor("#0F172A"),
    )
    label_style = ParagraphStyle(
        "ReceiptLabel",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=7.5,
        leading=9,
        textColor=colors.HexColor("#475569"),
    )
    value_style = ParagraphStyle(
        "ReceiptValue",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=8,
        leading=10,
        textColor=colors.HexColor("#0F172A"),
    )
    date_style = ParagraphStyle(
        "ReceiptDate",
        parent=value_style,
        fontName="Helvetica-Bold",
        fontSize=9,
        leading=11,
        textColor=theme_color,
    )
    table_header_style = ParagraphStyle(
        "ReceiptTableHeader",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=10,
        textColor=colors.white,
    )
    table_value_style = ParagraphStyle(
        "ReceiptTableValue",
        parent=value_style,
        fontSize=8,
        leading=10,
    )
    summary_label_style = ParagraphStyle(
        "ReceiptSummaryLabel",
        parent=label_style,
        fontSize=8,
        leading=10,
        textColor=colors.HexColor("#1E293B"),
    )
    words_style = ParagraphStyle(
        "ReceiptAmountWords",
        parent=value_style,
        fontName="Helvetica-Bold",
        fontSize=8,
        leading=11,
    )
    footer_style = ParagraphStyle(
        "ReceiptFooter",
        parent=value_style,
        fontSize=7.5,
        leading=10,
        textColor=colors.HexColor("#475569"),
    )
    signature_style = ParagraphStyle(
        "ReceiptSignature",
        parent=label_style,
        alignment=1,
        textColor=colors.HexColor("#334155"),
    )

    header = Table(
        [[
            [
                Paragraph(_clean_pdf_text(str(society_name).upper()), title_style),
                Paragraph(
                    f"{_clean_pdf_text(society_address)}<br/>Registration No.: {_clean_pdf_text(registration_no)}",
                    header_meta_style,
                ),
            ],
            Paragraph("OFFICIAL<br/>MAINTENANCE RECEIPT", badge_style),
        ]],
        colWidths=[usable_width - 140, 140],
    )
    header.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), theme_color),
        ("BOX", (0, 0), (-1, -1), 0.8, theme_color),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (1, 0), (1, 0), "CENTER"),
        ("LEFTPADDING", (0, 0), (-1, -1), 12),
        ("RIGHTPADDING", (0, 0), (-1, -1), 12),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LINEBEFORE", (1, 0), (1, 0), 0.8, colors.white),
    ]))
    story.extend([header, Spacer(1, 10)])

    half_width = usable_width / 2
    metadata_rows = [
        [
            ("Receipt No", data.get("receipt_number", "")),
            ("Flat Number", data.get("flat_number", "")),
            ("Resident Name", data.get("resident_name", "N/A")),
            ("Occupancy", occupancy),
        ],
        [
            ("Receipt Date", payment_date),
            ("Payment Mode", payment_mode),
            ("Ref / UTR No", data.get("reference_no", "N/A")),
            ("Status", "PAID"),
        ],
    ]
    metadata_cells = []
    for column in metadata_rows:
        cell_rows = [
            [
                Paragraph(f"{_clean_pdf_text(label)}:", label_style),
                Paragraph(_clean_pdf_text(value), date_style if label == "Receipt Date" else value_style),
            ]
            for label, value in column
        ]
        cell_table = Table(cell_rows, colWidths=[68, half_width - 84])
        cell_table.setStyle(TableStyle([
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ("RIGHTPADDING", (0, 0), (-1, -1), 2),
            ("TOPPADDING", (0, 0), (-1, -1), 4),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ]))
        metadata_cells.append(cell_table)

    metadata = Table([[metadata_cells[0], metadata_cells[1]]], colWidths=[half_width, half_width])
    metadata.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F8FAFC")),
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#CBD5E1")),
        ("INNERGRID", (0, 0), (-1, -1), 0.6, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.extend([metadata, Spacer(1, 10)])
    story.append(Paragraph("Itemized Particulars", section_style))
    story.append(Spacer(1, 4))

    description = str(months_covered)
    if not description.lower().startswith(("maintenance for ", "advance payment")):
        description = f"Maintenance for {description}"
    item_rows = [
        [
            Paragraph("Sr. No.", table_header_style),
            Paragraph("Description / Months Covered", table_header_style),
            Paragraph("Amount (Rs.)", table_header_style),
        ],
        [
            Paragraph("1", table_value_style),
            Paragraph(_clean_pdf_text(description), table_value_style),
            Paragraph(f"Rs. {amount_paid:,.2f}", table_value_style),
        ],
        ["", Paragraph("<b>Total Amount Paid</b>", summary_label_style), Paragraph(f"Rs. {amount_paid:,.2f}", table_value_style)],
        ["", Paragraph("<b>Remaining Pending Due</b>", summary_label_style), Paragraph(f"Rs. {remaining_due:,.2f}", table_value_style)],
        ["", Paragraph("<b>Advance Credit Balance</b>", summary_label_style), Paragraph(f"Rs. {advance_balance:,.2f}", table_value_style)],
    ]
    particulars = Table(item_rows, colWidths=[48, usable_width - 160, 112])
    particulars_style = [
        ("BACKGROUND", (0, 0), (-1, 0), theme_color),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("ALIGN", (2, 1), (2, -1), "RIGHT"),
        ("LEFTPADDING", (0, 0), (-1, -1), 7),
        ("RIGHTPADDING", (0, 0), (-1, -1), 7),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("BACKGROUND", (0, 2), (-1, -1), colors.HexColor("#F8FAFC")),
    ]
    particulars_style.append(("ALIGN", (1, 2), (1, -1), "LEFT"))
    particulars.setStyle(TableStyle(particulars_style))
    story.extend([particulars, Spacer(1, 8)])

    story.append(Paragraph(
        f"<b>Amount in Words:</b> {_clean_pdf_text(_amount_in_words(amount_paid))}",
        words_style,
    ))
    story.append(Spacer(1, 12))

    signature_box = Table(
        [[Paragraph("Receiver / Treasurer Signature", signature_style)], [Paragraph("<br/><br/><br/>", value_style)]],
        colWidths=[usable_width * 0.34],
    )
    signature_box.setStyle(TableStyle([
        ("BOX", (0, 0), (-1, -1), 0.8, colors.HexColor("#94A3B8")),
        ("ALIGN", (0, 0), (-1, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    footer_text = [
        Paragraph(_clean_pdf_text(footer_note), footer_style),
        Spacer(1, 4),
        Paragraph("This is a computer-generated receipt and does not require a physical signature.", footer_style),
    ]
    footer = Table([[footer_text, signature_box]], colWidths=[usable_width * 0.64, usable_width * 0.36])
    footer.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "BOTTOM"),
        ("LEFTPADDING", (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING", (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 0),
    ]))
    story.append(footer)

    doc.build([KeepInFrame(doc.width, doc.height, story, mode="shrink")])
    return pdf_path


def generate_defaulters_pdf(defaulters: list, society_info: dict) -> str:
    """
    Generates a printable PDF notice listing all pending dues defaulters.
    """
    output_dir = os.path.join(os.path.dirname(__file__), "..", "storage", "reports")
    os.makedirs(output_dir, exist_ok=True)
    pdf_path = os.path.join(output_dir, "defaulters_notice.pdf")

    doc = SimpleDocTemplate(
        pdf_path,
        pagesize=A4,
        rightMargin=30,
        leftMargin=30,
        topMargin=30,
        bottomMargin=30
    )

    story = []
    styles = getSampleStyleSheet()

    theme_hex = society_info.get("receipt_theme_color") or "#02AFF8"
    try:
        theme_color = colors.HexColor(theme_hex)
    except Exception:
        theme_color = colors.HexColor("#02AFF8")

    title_style = ParagraphStyle(
        'DefaulterTitle',
        parent=styles['Heading1'],
        fontSize=18,
        leading=22,
        textColor=colors.HexColor("#991B1B"),
        alignment=1,
        fontName="Helvetica-Bold"
    )
    society_style = ParagraphStyle(
        'DefaulterSoc',
        parent=styles['Normal'],
        fontSize=12,
        leading=15,
        textColor=colors.HexColor("#1E293B"),
        alignment=1,
        fontName="Helvetica-Bold"
    )
    meta_style = ParagraphStyle(
        'DefaulterMeta',
        parent=styles['Normal'],
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#64748B"),
        alignment=1,
        fontName="Helvetica"
    )
    th_style = ParagraphStyle(
        'DefaulterTH',
        parent=styles['Normal'],
        fontSize=9,
        leading=11,
        textColor=colors.white,
        fontName="Helvetica-Bold"
    )
    td_style = ParagraphStyle(
        'DefaulterTD',
        parent=styles['Normal'],
        fontSize=9,
        leading=11,
        textColor=colors.HexColor("#1E293B"),
        fontName="Helvetica"
    )
    td_bold = ParagraphStyle(
        'DefaulterTDBold',
        parent=styles['Normal'],
        fontSize=9,
        leading=11,
        textColor=colors.HexColor("#991B1B"),
        fontName="Helvetica-Bold"
    )

    story.append(Paragraph(society_info.get("society_name", "Rudraksh Society"), society_style))
    story.append(Paragraph(f"{society_info.get('society_address', '')} | Reg No: {society_info.get('registration_no', '')}", meta_style))
    story.append(Spacer(1, 8))
    story.append(Paragraph("OUTSTANDING MAINTENANCE DUES & DEFAULTERS NOTICE", title_style))
    story.append(Spacer(1, 14))

    table_data = [
        [
            Paragraph("Flat No", th_style),
            Paragraph("Resident / Owner", th_style),
            Paragraph("WhatsApp", th_style),
            Paragraph("Overdue Months", th_style),
            Paragraph("Total Pending Due", th_style),
        ]
    ]

    total_defaulter_sum = 0.0
    for d in defaulters:
        total_due = float(d.get("total_due", 0.0))
        total_defaulter_sum += total_due
        table_data.append([
            Paragraph(f"Flat {d.get('flat_number', '')}", td_style),
            Paragraph(str(d.get("resident_name", "")), td_style),
            Paragraph(str(d.get("whatsapp_number", "—") or "—"), td_style),
            Paragraph(f"{d.get('overdue_months_count', 0)} month(s)", td_style),
            Paragraph(f"Rs. {total_due:,.2f}", td_bold),
        ])

    table_data.append([
        Paragraph("<b>TOTAL</b>", td_style),
        Paragraph("", td_style),
        Paragraph("", td_style),
        Paragraph(f"<b>{len(defaulters)} Flats</b>", td_style),
        Paragraph(f"<b>Rs. {total_defaulter_sum:,.2f}</b>", td_bold),
    ])

    t = Table(table_data, colWidths=[75, 140, 110, 95, 115])
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor("#991B1B")),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor("#E2E8F0")),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('BACKGROUND', (0, -1), (-1, -1), colors.HexColor("#F1F5F9")),
    ]))
    story.append(t)
    story.append(Spacer(1, 20))

    note_style = ParagraphStyle(
        'NoticeNote',
        parent=styles['Normal'],
        fontSize=9,
        leading=12,
        textColor=colors.HexColor("#475569"),
        fontName="Helvetica-Oblique"
    )
    story.append(Paragraph("Members are requested to immediately clear overdue maintenance charges to avoid service disruptions and applicable late fees. For queries, contact the Managing Committee.", note_style))
    story.append(Spacer(1, 25))

    footer_table = Table(
        [[Paragraph("Issued by Managing Committee", td_style), Paragraph("Chairman / Secretary / Treasurer", td_bold)]],
        colWidths=[260, 275]
    )
    footer_table.setStyle(TableStyle([
        ('ALIGN', (0, 0), (0, 0), 'LEFT'),
        ('ALIGN', (1, 0), (1, 0), 'RIGHT'),
    ]))
    story.append(footer_table)

    doc.build(story)
    return pdf_path