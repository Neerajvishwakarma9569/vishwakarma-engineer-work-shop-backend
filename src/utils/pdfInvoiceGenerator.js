import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const money = (val) => Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatDate = (date) => (date ? new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

export function generateInvoicePDF(invoice, res) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 36, // 0.5 in
    info: {
      Title: `Invoice ${invoice.invoiceNumber || 'VEW-INV'}`,
      Author: 'Vishwakarma Engineer Workshop',
      Subject: `Tax Invoice for Order #${String(invoice.order?._id || invoice.order || '').slice(-6).toUpperCase()}`,
      Keywords: 'Invoice, Vishwakarma Workshop, Metal Fabrication',
    },
  });

  // Stream document directly to HTTP response or writable stream
  if (res) {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${invoice.invoiceNumber}.pdf"`);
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

  doc.fontSize(16).fillColor(primaryColor).font('Helvetica-Bold')
    .text(invoice.companyDetails?.name || 'VISHWAKARMA ENGINEER WORKSHOP', 100, y);

  doc.fontSize(8.5).font('Helvetica').fillColor(goldColor)
    .text(invoice.companyDetails?.tagline || 'Master Craftsmen in Metal Fabrication & Heavy Engineering', 100, y + 18);

  doc.fontSize(8).font('Helvetica').fillColor(textMuted)
    .text(invoice.companyDetails?.address || 'Industrial Area, Bypass Road, Ganj Basoda, Vidisha, MP - 464221', 100, y + 29)
    .text(`Phone: ${invoice.companyDetails?.phone || '+91 98260 12345'} | Email: ${invoice.companyDetails?.email || 'vishwakarmaworkshop@gmail.com'}`, 100, y + 40)
    .text(`GSTIN: ${invoice.companyDetails?.gstin || '23AAAFV1234M1Z8'} | State: ${invoice.companyDetails?.state || 'Madhya Pradesh'} (Code: ${invoice.companyDetails?.stateCode || '23'})`, 100, y + 51);

  // Big Invoice Title Badge on Top Right
  doc.rect(400, y, 160, 56).fillAndStroke('#FEF3C7', '#F59E0B');
  doc.fontSize(12).font('Helvetica-Bold').fillColor(goldColor)
    .text('TAX INVOICE', 400, y + 8, { width: 160, align: 'center' });
  doc.fontSize(9.5).font('Helvetica-Bold').fillColor(primaryColor)
    .text(invoice.invoiceNumber, 400, y + 24, { width: 160, align: 'center' });
  doc.fontSize(8).font('Helvetica').fillColor(textDark)
    .text(`Date: ${formatDate(invoice.invoiceDate)}`, 400, y + 38, { width: 160, align: 'center' });

  y += 74;
  doc.moveTo(36, y).lineTo(560, y).strokeColor(borderColor).stroke();
  y += 10;

  // 2. ORDER & PAYMENT DETAILS BAR
  doc.rect(36, y, 524, 42).fillAndStroke(bgLight, borderColor);

  const orderNum = String(invoice.order?._id || invoice.order || '').slice(-8).toUpperCase();
  const paymentMethodLabel = (invoice.paymentDetails?.paymentMethod || 'offline').replace('-', ' ').toUpperCase();
  const paymentStatus = (invoice.paymentDetails?.paymentStatus || 'pending').toUpperCase();

  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(textMuted).text('ORDER ID', 46, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text(`#${orderNum}`, 46, y + 18);

  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(textMuted).text('PAYMENT METHOD', 160, y + 6);
  doc.fontSize(9).font('Helvetica').fillColor(textDark).text(paymentMethodLabel, 160, y + 18);

  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(textMuted).text('PAYMENT STATUS', 300, y + 6);
  const statusColor = paymentStatus === 'PAID' ? '#16A34A' : '#D97706';
  doc.fontSize(9).font('Helvetica-Bold').fillColor(statusColor).text(paymentStatus, 300, y + 18);

  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(textMuted).text('TRANSACTION / REF', 420, y + 6);
  const txnRef = invoice.paymentDetails?.razorpayPaymentId || invoice.paymentDetails?.transactionId || 'COD / Direct';
  doc.fontSize(8.5).font('Helvetica').fillColor(textDark).text(txnRef.slice(0, 18), 420, y + 18);

  y += 50;

  // 3. BILLED TO & SHIPPED TO DETAILS
  const cust = invoice.customerDetails || {};
  doc.rect(36, y, 255, 78).fillAndStroke('#FFFFFF', borderColor);
  doc.fontSize(8).font('Helvetica-Bold').fillColor(goldColor).text('BILLED TO (CUSTOMER DETAILS)', 44, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text(cust.name || 'Customer', 44, y + 18);
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Phone: ${cust.phone || '—'}`, 44, y + 30)
    .text(`Email: ${cust.email || '—'}`, 44, y + 40)
    .text(`Address: ${cust.billingAddress || cust.shippingAddress || '—'}`, 44, y + 50, { width: 238, height: 24 });

  doc.rect(305, y, 255, 78).fillAndStroke('#FFFFFF', borderColor);
  doc.fontSize(8).font('Helvetica-Bold').fillColor(goldColor).text('SHIPPING & DELIVERY ADDRESS', 313, y + 6);
  doc.fontSize(9).font('Helvetica-Bold').fillColor(primaryColor).text(cust.name || 'Customer', 313, y + 18);
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Contact: ${cust.phone || '—'}`, 313, y + 30)
    .text(`PIN Code: ${cust.pinCode || '—'} | State: ${cust.state || 'Madhya Pradesh'}`, 313, y + 40)
    .text(`Delivery Location: ${cust.shippingAddress || cust.billingAddress || '—'}`, 313, y + 50, { width: 238, height: 24 });

  y += 88;

  // 4. ITEMS TABLE
  const tableHeaders = [
    { title: '#', width: 20, align: 'center' },
    { title: 'Item Description & Specs', width: 194, align: 'left' },
    { title: 'HSN', width: 40, align: 'center' },
    { title: 'Qty', width: 35, align: 'center' },
    { title: 'Unit Rate', width: 55, align: 'right' },
    { title: 'Disc.', width: 45, align: 'right' },
    { title: 'Taxable', width: 65, align: 'right' },
    { title: 'Total (₹)', width: 70, align: 'right' },
  ];

  // Table Header Background
  doc.rect(36, y, 524, 20).fillAndStroke(primaryColor, primaryColor);
  let curX = 36;
  tableHeaders.forEach((col) => {
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#FFFFFF')
      .text(col.title, curX + 2, y + 5, { width: col.width - 4, align: col.align });
    curX += col.width;
  });

  y += 20;

  // Table Rows
  const items = invoice.items || [];
  items.forEach((item, index) => {
    const rowBg = index % 2 === 0 ? '#FFFFFF' : bgLight;
    doc.rect(36, y, 524, 22).fillAndStroke(rowBg, borderColor);

    curX = 36;
    doc.fontSize(7.5).font('Helvetica').fillColor(textDark);

    // Index
    doc.text(String(index + 1), curX, y + 6, { width: 20, align: 'center' });
    curX += 20;

    // Name
    doc.font('Helvetica-Bold').text(item.name || 'Fabrication Item', curX + 4, y + 6, { width: 190, ellipsis: true });
    curX += 194;

    // HSN
    doc.font('Helvetica').text(item.hsnCode || '7308', curX, y + 6, { width: 40, align: 'center' });
    curX += 40;

    // Qty
    doc.text(`${item.quantity} ${item.unit || 'Nos'}`, curX, y + 6, { width: 35, align: 'center' });
    curX += 35;

    // Rate
    doc.text(money(item.unitPrice), curX, y + 6, { width: 55, align: 'right' });
    curX += 55;

    // Discount
    const discText = item.discountAmount > 0 ? `-${money(item.discountAmount)}` : '0.00';
    doc.text(discText, curX, y + 6, { width: 45, align: 'right' });
    curX += 45;

    // Taxable
    doc.text(money(item.taxableAmount), curX, y + 6, { width: 65, align: 'right' });
    curX += 65;

    // Total
    doc.font('Helvetica-Bold').text(money(item.totalAmount), curX, y + 6, { width: 70, align: 'right' });

    y += 22;
  });

  y += 6;

  // 5. SUMMARY SECTION (Bank Details on Left, Totals on Right)
  const summaryBoxY = y;

  // Bank Info Card
  doc.rect(36, summaryBoxY, 260, 94).fillAndStroke(bgLight, borderColor);
  doc.fontSize(8).font('Helvetica-Bold').fillColor(goldColor).text('BANK TRANSFER & WORKSHOP UPI DETAILS', 44, summaryBoxY + 6);
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Bank Name: ${invoice.companyDetails?.bankDetails?.bankName || 'State Bank of India'}`, 44, summaryBoxY + 20)
    .text(`Account No: ${invoice.companyDetails?.bankDetails?.accountNumber || '389012345678'}`, 44, summaryBoxY + 32)
    .text(`IFSC Code: ${invoice.companyDetails?.bankDetails?.ifscCode || 'SBIN0001234'}`, 44, summaryBoxY + 44)
    .text(`Branch: ${invoice.companyDetails?.bankDetails?.branch || 'Ganj Basoda, MP'}`, 44, summaryBoxY + 56)
    .text(`UPI VPA: ${invoice.companyDetails?.bankDetails?.upiId || 'vishwakarmaworkshop@sbi'}`, 44, summaryBoxY + 68)
    .fillColor('#16A34A').font('Helvetica-Bold').text('Verified Workshop Payment Account', 44, summaryBoxY + 80);

  // Price Totals Table
  const pSum = invoice.priceSummary || {};
  const totalX = 310;
  const totalWidth = 250;
  let tY = summaryBoxY;

  const totalLines = [
    { label: 'Subtotal (Gross Value):', val: money(pSum.subtotal) },
    { label: 'Total Discount Applied:', val: pSum.discountTotal > 0 ? `-${money(pSum.discountTotal)}` : '0.00' },
    { label: 'Taxable Amount:', val: money(pSum.taxableAmount) },
  ];

  if (pSum.cgstTotal > 0 || pSum.sgstTotal > 0) {
    totalLines.push({ label: 'CGST (9%):', val: money(pSum.cgstTotal) });
    totalLines.push({ label: 'SGST (9%):', val: money(pSum.sgstTotal) });
  } else if (pSum.igstTotal > 0) {
    totalLines.push({ label: 'IGST (18%):', val: money(pSum.igstTotal) });
  }

  if (pSum.shippingCharges > 0) {
    totalLines.push({ label: 'Packaging & Delivery Charges:', val: money(pSum.shippingCharges) });
  }

  totalLines.forEach((row) => {
    doc.fontSize(7.5).font('Helvetica').fillColor(textMuted).text(row.label, totalX, tY, { width: 140 });
    doc.font('Helvetica-Bold').fillColor(textDark).text(`₹ ${row.val}`, totalX + 140, tY, { width: 110, align: 'right' });
    tY += 13;
  });

  // Grand Total Box
  doc.rect(totalX, tY + 2, totalWidth, 24).fillAndStroke(primaryColor, primaryColor);
  doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#FFC629')
    .text('GRAND TOTAL (INR):', totalX + 8, tY + 8);
  doc.fontSize(11).font('Helvetica-Bold').fillColor('#FFFFFF')
    .text(`₹ ${money(pSum.grandTotal)}`, totalX + 110, tY + 7, { width: 132, align: 'right' });

  y = summaryBoxY + 104;

  // 6. AMOUNT IN WORDS
  doc.rect(36, y, 524, 20).fillAndStroke('#FEFCE8', '#FEF08A');
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(goldColor)
    .text('AMOUNT IN WORDS: ', 44, y + 5, { continued: true })
    .font('Helvetica').fillColor(textDark)
    .text(pSum.amountInWords || 'Rupees Only');

  y += 28;

  // 7. TERMS & SIGNATURE BOX
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(primaryColor).text('TERMS & CONDITIONS:', 36, y);
  y += 10;
  const terms = (invoice.termsAndConditions && invoice.termsAndConditions.length)
    ? invoice.termsAndConditions
    : [
      '1. Goods once manufactured as per agreed specs cannot be returned without prior workshop inspection.',
      '2. Structural fabrication warranty covers welding joints for 12 months under normal operation.',
      '3. Subject to Ganj Basoda, Madhya Pradesh legal jurisdiction only.',
    ];

  terms.slice(0, 4).forEach((term, idx) => {
    doc.fontSize(6.5).font('Helvetica').fillColor(textMuted)
      .text(`• ${term}`, 36, y, { width: 340 });
    y += 9;
  });

  // Signature Block on Right
  const sigBoxY = y - 36;
  doc.fontSize(7).font('Helvetica-Bold').fillColor(primaryColor)
    .text('For VISHWAKARMA ENGINEER WORKSHOP', 400, sigBoxY, { width: 160, align: 'center' });
  doc.fontSize(6.5).font('Helvetica').fillColor(textMuted)
    .text('(Authorized Signatory)', 400, sigBoxY + 36, { width: 160, align: 'center' });
  doc.moveTo(410, sigBoxY + 34).lineTo(550, sigBoxY + 34).strokeColor(borderColor).stroke();

  // Footer Message
  doc.fontSize(8).font('Helvetica-Bold').fillColor(goldColor)
    .text('Thank you for trusting Vishwakarma Engineer Workshop for your metal fabrication needs!', 36, 800, { width: 524, align: 'center' });

  doc.end();
}

export default generateInvoicePDF;
