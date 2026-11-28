import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const money = (val) =>
  Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const formatDate = (date) =>
  date
    ? new Date(date).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : '—';

export function generateInvoicePDF(invoice, res) {
  const isGst = invoice.isGstApplicable !== false && invoice.invoiceType !== 'bill_of_supply';
  const docTypeTitle = isGst ? 'TAX INVOICE' : 'BILL OF SUPPLY';

  const doc = new PDFDocument({
    size: 'A4',
    margin: 36, // 0.5 in
    info: {
      Title: `${docTypeTitle} ${invoice.invoiceNumber || 'VEW-INV'}`,
      Author: 'Vishwakarma Engineer Workshop',
      Subject: `${docTypeTitle} for ${invoice.customerDetails?.name || 'Customer'}`,
      Keywords: 'Invoice, Vishwakarma Workshop, Metal Fabrication, GST',
    },
  });

  // Stream document directly to HTTP response or writable stream
  if (res) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${invoice.invoiceNumber || 'invoice'}.pdf"`);
    }
    doc.pipe(res);
  }

  const primaryColor = '#0C2142';
  const goldColor = '#B45309';
  const textDark = '#1E293B';
  const textMuted = '#64748B';
  const borderColor = '#CBD5E1';
  const bgLight = '#F8FAFC';

  let y = 36;

  // 1. HEADER WITH LOGO & COMPANY INFO
  const logoPath = path.join(__dirname, '../assets/logo.png');
  if (fs.existsSync(logoPath)) {
    try {
      doc.image(logoPath, 36, y, { width: 55 });
    } catch {}
  }

  doc.fontSize(15).fillColor(primaryColor).font('Helvetica-Bold')
    .text(invoice.companyDetails?.name || 'VISHWAKARMA ENGINEER WORKSHOP', 100, y);

  doc.fontSize(8.5).font('Helvetica').fillColor(goldColor)
    .text(invoice.companyDetails?.tagline || 'Master Craftsmen in Metal Fabrication & Heavy Engineering', 100, y + 17);

  doc.fontSize(7.5).font('Helvetica').fillColor(textMuted)
    .text(invoice.companyDetails?.address || 'Industrial Area, Bypass Road, Ganj Basoda, Vidisha, MP - 464221', 100, y + 28)
    .text(`Phone: ${invoice.companyDetails?.phone || '+91 98260 12345'} | Email: ${invoice.companyDetails?.email || 'vishwakarmaworkshop@gmail.com'}`, 100, y + 38)
    .text(
      isGst
        ? `GSTIN: ${invoice.companyDetails?.gstin || '23AAAFV1234M1Z8'} | State: ${invoice.companyDetails?.state || 'Madhya Pradesh'} (Code: ${invoice.companyDetails?.stateCode || '23'})`
        : `Non-GST Retail Supply | State: ${invoice.companyDetails?.state || 'Madhya Pradesh'} (Code: ${invoice.companyDetails?.stateCode || '23'})`,
      100,
      y + 48
    );

  // Big Invoice Title Badge on Top Right
  const badgeWidth = 170;
  const badgeX = 560 - badgeWidth;
  doc.rect(badgeX, y, badgeWidth, 58).fillAndStroke(isGst ? '#FEF3C7' : '#F1F5F9', isGst ? '#F59E0B' : '#94A3B8');
  doc.fontSize(11).font('Helvetica-Bold').fillColor(isGst ? goldColor : primaryColor)
    .text(docTypeTitle, badgeX, y + 6, { width: badgeWidth, align: 'center' });
  doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor)
    .text(invoice.invoiceNumber || 'VEW-INV', badgeX, y + 21, { width: badgeWidth, align: 'center' });
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Date: ${formatDate(invoice.invoiceDate)}`, badgeX, y + 34, { width: badgeWidth, align: 'center' });
  if (!isGst) {
    doc.fontSize(6).font('Helvetica-Bold').fillColor('#64748B')
      .text('Composition / Non-GST Supply', badgeX, y + 46, { width: badgeWidth, align: 'center' });
  }

  y += 74;
  doc.moveTo(36, y).lineTo(560, y).strokeColor(borderColor).stroke();
  y += 8;

  // 2. ORDER & PAYMENT DETAILS BAR
  doc.rect(36, y, 524, 40).fillAndStroke(bgLight, borderColor);

  const orderNum = invoice.order
    ? String(invoice.order?._id || invoice.order).slice(-8).toUpperCase()
    : (invoice.source === 'counter_pos' ? 'COUNTER / POS' : 'DIRECT / WORKSHOP');
  const paymentMethodLabel = (invoice.paymentDetails?.paymentMethod || 'cash').replace('-', ' ').toUpperCase();
  const paymentStatus = (invoice.paymentDetails?.paymentStatus || 'pending').toUpperCase();

  doc.fontSize(7).font('Helvetica-Bold').fillColor(textMuted).text('BILL SOURCE / REF', 44, y + 6);
  doc.fontSize(8.5).font('Helvetica-Bold').fillColor(primaryColor).text(orderNum, 44, y + 18);

  doc.fontSize(7).font('Helvetica-Bold').fillColor(textMuted).text('PAYMENT MODE', 170, y + 6);
  doc.fontSize(8.5).font('Helvetica').fillColor(textDark).text(paymentMethodLabel, 170, y + 18);

  doc.fontSize(7).font('Helvetica-Bold').fillColor(textMuted).text('PAYMENT STATUS', 300, y + 6);
  const statusColor = paymentStatus === 'PAID' ? '#16A34A' : paymentStatus === 'PARTIALLY_PAID' ? '#D97706' : '#DC2626';
  doc.fontSize(8.5).font('Helvetica-Bold').fillColor(statusColor).text(paymentStatus.replace('_', ' '), 300, y + 18);

  doc.fontSize(7).font('Helvetica-Bold').fillColor(textMuted).text('PLACE OF SUPPLY', 420, y + 6);
  const posText = invoice.placeOfSupply || invoice.customerDetails?.state || 'Madhya Pradesh (23)';
  doc.fontSize(8.5).font('Helvetica').fillColor(textDark).text(posText.slice(0, 20), 420, y + 18);

  y += 48;

  // 3. BILLED TO & SHIPPED TO DETAILS
  const cust = invoice.customerDetails || {};
  doc.rect(36, y, 255, 78).fillAndStroke('#FFFFFF', borderColor);
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(goldColor).text('BILLED TO (CUSTOMER DETAILS)', 44, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text(cust.name || 'Walk-in Customer', 44, y + 17);
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Phone: ${cust.phone || '—'}`, 44, y + 29)
    .text(`Email: ${cust.email || '—'}`, 44, y + 39)
    .text(`Address: ${cust.billingAddress || cust.shippingAddress || 'Workshop Counter / Local'}`, 44, y + 49, { width: 238, height: 24 });
  if (cust.gstin) {
    doc.fontSize(7).font('Helvetica-Bold').fillColor(primaryColor)
      .text(`Buyer GSTIN: ${cust.gstin}`, 44, y + 66);
  }

  doc.rect(305, y, 255, 78).fillAndStroke('#FFFFFF', borderColor);
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(goldColor).text('SHIPPING / DELIVERY DESTINATION', 313, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text(cust.name || 'Walk-in Customer', 313, y + 17);
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Contact: ${cust.phone || '—'}`, 313, y + 29)
    .text(`PIN: ${cust.pinCode || '—'} | State: ${cust.state || 'Madhya Pradesh'}`, 313, y + 39)
    .text(`Location: ${cust.shippingAddress || cust.billingAddress || 'Workshop Counter / Direct Delivery'}`, 313, y + 49, { width: 238, height: 24 });

  y += 86;

  // 4. ITEMS TABLE
  const tableHeaders = [
    { title: '#', width: 20, align: 'center' },
    { title: 'Item Description & Specs', width: 180, align: 'left' },
    { title: 'HSN/SAC', width: 45, align: 'center' },
    { title: 'Qty', width: 45, align: 'center' },
    { title: 'Rate (₹)', width: 55, align: 'right' },
    { title: 'Disc', width: 40, align: 'right' },
    { title: 'Taxable', width: 65, align: 'right' },
    { title: 'Total (₹)', width: 74, align: 'right' },
  ];

  doc.rect(36, y, 524, 20).fillAndStroke(primaryColor, primaryColor);
  let curX = 36;
  tableHeaders.forEach((col) => {
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#FFFFFF')
      .text(col.title, curX + 2, y + 5, { width: col.width - 4, align: col.align });
    curX += col.width;
  });

  y += 20;

  const items = invoice.items || [];
  items.forEach((item, index) => {
    const rowBg = index % 2 === 0 ? '#FFFFFF' : bgLight;
    doc.rect(36, y, 524, 20).fillAndStroke(rowBg, borderColor);

    curX = 36;
    doc.fontSize(7).font('Helvetica').fillColor(textDark);

    // #
    doc.text(String(index + 1), curX, y + 5, { width: 20, align: 'center' });
    curX += 20;

    // Name
    doc.font('Helvetica-Bold').text(item.name || 'Fabrication Item', curX + 4, y + 5, { width: 174, ellipsis: true });
    curX += 180;

    // HSN
    doc.font('Helvetica').text(item.hsnCode || '7308', curX, y + 5, { width: 45, align: 'center' });
    curX += 45;

    // Qty
    doc.text(`${item.quantity} ${item.unit || 'Nos'}`, curX, y + 5, { width: 45, align: 'center' });
    curX += 45;

    // Rate
    doc.text(money(item.unitPrice), curX, y + 5, { width: 55, align: 'right' });
    curX += 55;

    // Disc
    const discText = item.discountAmount > 0 ? `-${money(item.discountAmount)}` : '0.00';
    doc.text(discText, curX, y + 5, { width: 40, align: 'right' });
    curX += 40;

    // Taxable
    doc.text(money(item.taxableAmount), curX, y + 5, { width: 65, align: 'right' });
    curX += 65;

    // Total
    doc.font('Helvetica-Bold').text(money(item.totalAmount), curX, y + 5, { width: 70, align: 'right' });

    y += 20;
  });

  y += 6;

  // 5. SUMMARY & TOTALS
  const summaryBoxY = y;

  // Bank Info & Workshop Verification on Left
  doc.rect(36, summaryBoxY, 255, 110).fillAndStroke(bgLight, borderColor);
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(goldColor)
    .text('BANK TRANSFER & WORKSHOP UPI DETAILS', 44, summaryBoxY + 6);
  doc.fontSize(7).font('Helvetica').fillColor(textDark)
    .text(`Bank: ${invoice.companyDetails?.bankDetails?.bankName || 'State Bank of India'}`, 44, summaryBoxY + 18)
    .text(`Account No: ${invoice.companyDetails?.bankDetails?.accountNumber || '389012345678'}`, 44, summaryBoxY + 29)
    .text(`Account Name: ${invoice.companyDetails?.bankDetails?.accountHolderName || 'Vishwakarma Engineer Workshop'}`, 44, summaryBoxY + 40)
    .text(`IFSC Code: ${invoice.companyDetails?.bankDetails?.ifscCode || 'SBIN0001234'}`, 44, summaryBoxY + 51)
    .text(`Branch: ${invoice.companyDetails?.bankDetails?.branch || 'Ganj Basoda Branch'}`, 44, summaryBoxY + 62)
    .text(`UPI VPA: ${invoice.companyDetails?.bankDetails?.upiId || 'vishwakarmaworkshop@sbi'}`, 44, summaryBoxY + 73);

  // Payment Balance Status Box inside Bank Card
  const amtPaid = invoice.amountPaid || (paymentStatus === 'PAID' ? invoice.priceSummary?.grandTotal : 0) || 0;
  const balDue = invoice.balanceDue !== undefined ? invoice.balanceDue : Math.max(0, (invoice.priceSummary?.grandTotal || 0) - amtPaid);
  doc.rect(44, summaryBoxY + 86, 238, 18).fillAndStroke('#FFFFFF', borderColor);
  doc.fontSize(7).font('Helvetica-Bold').fillColor('#16A34A')
    .text(`Paid: ₹${money(amtPaid)}`, 50, summaryBoxY + 91);
  doc.fontSize(7).font('Helvetica-Bold').fillColor(balDue > 0 ? '#DC2626' : '#16A34A')
    .text(`Balance Due: ₹${money(balDue)}`, 160, summaryBoxY + 91, { align: 'right', width: 116 });

  // Price Calculation Table on Right
  const pSum = invoice.priceSummary || {};
  const addCharges = invoice.additionalCharges || {};
  const totalX = 305;
  const totalWidth = 255;
  let tY = summaryBoxY;

  const totalLines = [
    { label: 'Subtotal (Items Gross):', val: money(pSum.subtotal) },
  ];

  if (pSum.discountTotal > 0 || pSum.itemDiscountTotal > 0) {
    totalLines.push({
      label: 'Discount Allowed:',
      val: `-${money(pSum.discountTotal || pSum.itemDiscountTotal)}`,
    });
  }

  // Additional Charges
  if (addCharges.labourCharges > 0) {
    totalLines.push({ label: 'Labour / Fabrication Charges:', val: money(addCharges.labourCharges) });
  }
  if (addCharges.transportationCharges > 0 || pSum.shippingCharges > 0) {
    totalLines.push({
      label: 'Transport / Shipping Charges:',
      val: money((addCharges.transportationCharges || 0) + (pSum.shippingCharges || 0)),
    });
  }
  if (addCharges.installationCharges > 0) {
    totalLines.push({ label: 'Installation / Fitting Charges:', val: money(addCharges.installationCharges) });
  }
  if (addCharges.otherWorkshopCharges > 0) {
    totalLines.push({ label: 'Other Workshop Charges:', val: money(addCharges.otherWorkshopCharges) });
  }

  totalLines.push({ label: 'Taxable Amount:', val: money(pSum.taxableAmount) });

  if (isGst) {
    if (pSum.cgstTotal > 0 || pSum.sgstTotal > 0) {
      totalLines.push({ label: 'CGST (Central Tax):', val: money(pSum.cgstTotal) });
      totalLines.push({ label: 'SGST (State Tax):', val: money(pSum.sgstTotal) });
    } else if (pSum.igstTotal > 0) {
      totalLines.push({ label: 'IGST (Integrated Tax):', val: money(pSum.igstTotal) });
    }
  }

  totalLines.forEach((row) => {
    doc.fontSize(7).font('Helvetica').fillColor(textMuted).text(row.label, totalX, tY, { width: 145 });
    doc.font('Helvetica-Bold').fillColor(textDark).text(`₹ ${row.val}`, totalX + 145, tY, { width: 105, align: 'right' });
    tY += 11;
  });

  // Grand Total Box
  doc.rect(totalX, tY + 2, totalWidth, 22).fillAndStroke(primaryColor, primaryColor);
  doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#FFC629')
    .text('GRAND TOTAL (INR):', totalX + 8, tY + 7);
  doc.fontSize(10).font('Helvetica-Bold').fillColor('#FFFFFF')
    .text(`₹ ${money(pSum.grandTotal)}`, totalX + 110, tY + 6, { width: 138, align: 'right' });

  y = summaryBoxY + 118;

  // 6. AMOUNT IN WORDS
  doc.rect(36, y, 524, 18).fillAndStroke('#FEFCE8', '#FEF08A');
  doc.fontSize(7).font('Helvetica-Bold').fillColor(goldColor)
    .text('AMOUNT IN WORDS: ', 44, y + 4, { continued: true })
    .font('Helvetica').fillColor(textDark)
    .text(pSum.amountInWords || 'Rupees Only');

  y += 24;

  // 7. TERMS & SIGNATURE BLOCK
  doc.fontSize(7).font('Helvetica-Bold').fillColor(primaryColor).text('TERMS & CONDITIONS:', 36, y);
  y += 8;
  const terms =
    invoice.termsAndConditions && invoice.termsAndConditions.length
      ? invoice.termsAndConditions
      : [
          'All metal fabrication goods are custom-built as per specifications and industrial tolerances.',
          'Standard 1-year workshop warranty on welding joints and structural integrity under normal operation.',
          'Payment terms as per agreed schedule. Interest @ 18% p.a. charged on overdue balances.',
          'Subject to Ganj Basoda, Madhya Pradesh legal jurisdiction only.',
        ];

  terms.slice(0, 4).forEach((term) => {
    doc.fontSize(6).font('Helvetica').fillColor(textMuted)
      .text(`• ${term}`, 36, y, { width: 340 });
    y += 8;
  });

  // Signature Block
  const sigBoxY = y - 32;
  doc.fontSize(6.5).font('Helvetica-Bold').fillColor(primaryColor)
    .text('For VISHWAKARMA ENGINEER WORKSHOP', 390, sigBoxY, { width: 170, align: 'center' });
  doc.fontSize(6).font('Helvetica').fillColor(textMuted)
    .text('(Authorized Signatory / Workshop Manager)', 390, sigBoxY + 32, { width: 170, align: 'center' });
  doc.moveTo(400, sigBoxY + 30).lineTo(550, sigBoxY + 30).strokeColor(borderColor).stroke();

  // Footer Message
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(goldColor)
    .text('Thank you for trusting Vishwakarma Engineer Workshop for your metal fabrication & engineering needs!', 36, 805, {
      width: 524,
      align: 'center',
    });

  doc.end();
}

/**
 * Generate official GST Credit Note PDF
 */
export function generateCreditNotePDF(creditNote, res) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    info: {
      Title: `Credit Note ${creditNote.creditNoteNumber || 'VEW-CN'}`,
      Author: 'Vishwakarma Engineer Workshop',
      Subject: `GST Credit Note against Invoice ${creditNote.originalInvoiceNumber}`,
      Keywords: 'Credit Note, GST, Vishwakarma Workshop, Refund',
    },
  });

  if (res) {
    if (typeof res.setHeader === 'function') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${creditNote.creditNoteNumber || 'credit_note'}.pdf"`);
    }
    doc.pipe(res);
  }

  const primaryColor = '#7F1D1D'; // Crimson / Red theme for Credit Notes
  const darkNavy = '#0C2142';
  const textDark = '#1E293B';
  const textMuted = '#64748B';
  const borderColor = '#CBD5E1';
  const bgLight = '#FEF2F2';

  let y = 36;

  // 1. Header
  doc.fontSize(15).fillColor(darkNavy).font('Helvetica-Bold')
    .text('VISHWAKARMA ENGINEER WORKSHOP', 36, y);
  doc.fontSize(8).font('Helvetica').fillColor(textMuted)
    .text('Industrial Area, Bypass Road, Ganj Basoda, Vidisha, MP - 464221 | Phone: +91 98260 12345', 36, y + 18)
    .text('GSTIN: 23AAAFV1234M1Z8 | State: Madhya Pradesh (Code: 23)', 36, y + 28);

  // Credit Note Badge
  const badgeWidth = 175;
  const badgeX = 560 - badgeWidth;
  doc.rect(badgeX, y, badgeWidth, 54).fillAndStroke(bgLight, '#EF4444');
  doc.fontSize(11).font('Helvetica-Bold').fillColor(primaryColor)
    .text('CREDIT NOTE', badgeX, y + 6, { width: badgeWidth, align: 'center' });
  doc.fontSize(9).font('Helvetica-Bold').fillColor(darkNavy)
    .text(creditNote.creditNoteNumber, badgeX, y + 20, { width: badgeWidth, align: 'center' });
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Date: ${formatDate(creditNote.creditNoteDate)}`, badgeX, y + 34, { width: badgeWidth, align: 'center' });

  y += 66;
  doc.moveTo(36, y).lineTo(560, y).strokeColor(borderColor).stroke();
  y += 8;

  // 2. Reference to Original Invoice Bar
  doc.rect(36, y, 524, 38).fillAndStroke('#FFFBEB', '#F59E0B');
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#92400E').text('ORIGINAL INVOICE NUMBER', 44, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(darkNavy).text(creditNote.originalInvoiceNumber || '—', 44, y + 18);

  doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#92400E').text('REASON FOR CREDIT NOTE', 210, y + 6);
  const reasonText = (creditNote.reason || 'sales_return').replace(/_/g, ' ').toUpperCase();
  doc.fontSize(8.5).font('Helvetica').fillColor(textDark).text(reasonText, 210, y + 18);

  doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#92400E').text('REFUND STATUS', 390, y + 6);
  const refStatus = (creditNote.refundStatus || 'refunded_cash').replace(/_/g, ' ').toUpperCase();
  doc.fontSize(8.5).font('Helvetica-Bold').fillColor(primaryColor).text(refStatus, 390, y + 18);

  y += 46;

  // 3. Customer Information
  const cust = creditNote.customerDetails || {};
  doc.rect(36, y, 524, 52).fillAndStroke('#FFFFFF', borderColor);
  doc.fontSize(8).font('Helvetica-Bold').fillColor(primaryColor).text('ISSUED TO (CUSTOMER DETAILS)', 44, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(darkNavy).text(cust.name || 'Customer', 44, y + 17);
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Phone: ${cust.phone || '—'} | Email: ${cust.email || '—'} | State: ${cust.state || 'Madhya Pradesh'}`, 44, y + 29)
    .text(`Address: ${cust.billingAddress || 'Local / Workshop'} ${cust.gstin ? `| Buyer GSTIN: ${cust.gstin}` : ''}`, 44, y + 39);

  y += 60;

  // 4. Items Table
  const tableHeaders = [
    { title: '#', width: 20, align: 'center' },
    { title: 'Item Returned / Credited', width: 190, align: 'left' },
    { title: 'HSN/SAC', width: 45, align: 'center' },
    { title: 'Qty', width: 45, align: 'center' },
    { title: 'Rate (₹)', width: 55, align: 'right' },
    { title: 'Taxable', width: 75, align: 'right' },
    { title: 'Total (₹)', width: 94, align: 'right' },
  ];

  doc.rect(36, y, 524, 20).fillAndStroke(primaryColor, primaryColor);
  let curX = 36;
  tableHeaders.forEach((col) => {
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#FFFFFF')
      .text(col.title, curX + 2, y + 5, { width: col.width - 4, align: col.align });
    curX += col.width;
  });

  y += 20;

  const items = creditNote.items || [];
  items.forEach((item, index) => {
    const rowBg = index % 2 === 0 ? '#FFFFFF' : bgLight;
    doc.rect(36, y, 524, 20).fillAndStroke(rowBg, borderColor);

    curX = 36;
    doc.fontSize(7).font('Helvetica').fillColor(textDark);
    doc.text(String(index + 1), curX, y + 5, { width: 20, align: 'center' });
    curX += 20;
    doc.font('Helvetica-Bold').text(item.name || 'Returned Fabrication Item', curX + 4, y + 5, { width: 184, ellipsis: true });
    curX += 190;
    doc.font('Helvetica').text(item.hsnCode || '7308', curX, y + 5, { width: 45, align: 'center' });
    curX += 45;
    doc.text(`${item.quantity} ${item.unit || 'Nos'}`, curX, y + 5, { width: 45, align: 'center' });
    curX += 45;
    doc.text(money(item.unitPrice), curX, y + 5, { width: 55, align: 'right' });
    curX += 55;
    doc.text(money(item.taxableAmount), curX, y + 5, { width: 75, align: 'right' });
    curX += 75;
    doc.font('Helvetica-Bold').text(money(item.totalAmount), curX, y + 5, { width: 90, align: 'right' });

    y += 20;
  });

  y += 8;

  // 5. Totals
  const totalX = 305;
  const totalWidth = 255;
  let tY = y;

  const summaryLines = [
    { label: 'Credited Taxable Amount:', val: money(creditNote.taxableAmount) },
  ];
  if (creditNote.cgstTotal > 0 || creditNote.sgstTotal > 0) {
    summaryLines.push({ label: 'CGST Reversal:', val: money(creditNote.cgstTotal) });
    summaryLines.push({ label: 'SGST Reversal:', val: money(creditNote.sgstTotal) });
  } else if (creditNote.igstTotal > 0) {
    summaryLines.push({ label: 'IGST Reversal:', val: money(creditNote.igstTotal) });
  }

  summaryLines.forEach((row) => {
    doc.fontSize(7.5).font('Helvetica').fillColor(textMuted).text(row.label, totalX, tY, { width: 150 });
    doc.font('Helvetica-Bold').fillColor(textDark).text(`₹ ${row.val}`, totalX + 150, tY, { width: 100, align: 'right' });
    tY += 12;
  });

  doc.rect(totalX, tY + 2, totalWidth, 22).fillAndStroke(primaryColor, primaryColor);
  doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#FFFFFF')
    .text('TOTAL CREDIT VALUE:', totalX + 8, tY + 7);
  doc.fontSize(10).font('Helvetica-Bold').fillColor('#FFFFFF')
    .text(`₹ ${money(creditNote.totalAmount)}`, totalX + 120, tY + 6, { width: 128, align: 'right' });

  y = tY + 32;

  // Amount in words
  doc.rect(36, y, 524, 20).fillAndStroke('#FEF2F2', '#FCA5A5');
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(primaryColor)
    .text('TOTAL AMOUNT IN WORDS: ', 44, y + 5, { continued: true })
    .font('Helvetica').fillColor(textDark)
    .text(creditNote.amountInWords || 'Rupees Only');

  y += 30;

  // Notes & Reason description
  if (creditNote.reasonDescription || creditNote.notes) {
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor(darkNavy).text('REMARKS / AUDIT NOTE:', 36, y);
    doc.fontSize(7).font('Helvetica').fillColor(textMuted)
      .text(creditNote.reasonDescription || creditNote.notes, 36, y + 10, { width: 340 });
  }

  // Signature Block
  const sigY = y + 15;
  doc.fontSize(7).font('Helvetica-Bold').fillColor(primaryColor)
    .text('For VISHWAKARMA ENGINEER WORKSHOP', 390, sigY, { width: 170, align: 'center' });
  doc.fontSize(6.5).font('Helvetica').fillColor(textMuted)
    .text('(Authorized Signatory / Accounting)', 390, sigY + 34, { width: 170, align: 'center' });
  doc.moveTo(400, sigY + 32).lineTo(550, sigY + 32).strokeColor(borderColor).stroke();

  doc.end();
}

export default generateInvoicePDF;
