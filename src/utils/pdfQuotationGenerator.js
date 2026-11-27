import PDFDocument from 'pdfkit';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const money = (val) => Number(val || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const formatDate = (date) => (date ? new Date(date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

export function generateQuotationPDF(quotation, res) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    info: {
      Title: `Quotation ${quotation.quotationNumber}`,
      Author: 'Vishwakarma Engineer Workshop',
      Subject: 'Commercial Fabrication Quotation & Estimate',
    },
  });

  if (res) {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${quotation.quotationNumber}.pdf"`);
    doc.pipe(res);
  }

  const primaryColor = '#0C2142';
  const goldColor = '#B45309';
  const textDark = '#1E293B';
  const textMuted = '#64748B';
  const borderColor = '#CBD5E1';
  const bgLight = '#F8FAFC';

  let y = 36;

  // Header
  const logoPath = path.join(__dirname, '../assets/logo.png');
  if (fs.existsSync(logoPath)) {
    try {
      doc.image(logoPath, 36, y, { width: 55 });
    } catch {}
  }

  doc.fontSize(16).fillColor(primaryColor).font('Helvetica-Bold')
    .text('VISHWAKARMA ENGINEER WORKSHOP', 100, y);

  doc.fontSize(8.5).font('Helvetica').fillColor(goldColor)
    .text('Engineering, Metal Fabrication, Gates, Grills, Sheds & Industrial Works', 100, y + 18);

  doc.fontSize(8).font('Helvetica').fillColor(textMuted)
    .text('Industrial Area, Bypass Road, Ganj Basoda, Vidisha, MP - 464221', 100, y + 29)
    .text('Phone: +91 98260 12345 | Email: vishwakarmaworkshop@gmail.com', 100, y + 40)
    .text('GSTIN: 23AAAFV1234M1Z8 | State: Madhya Pradesh (Code: 23)', 100, y + 51);

  // Big Quotation Badge
  doc.rect(400, y, 160, 56).fillAndStroke('#EFF6FF', '#3B82F6');
  doc.fontSize(11).font('Helvetica-Bold').fillColor('#1D4ED8')
    .text('OFFICIAL ESTIMATE', 400, y + 8, { width: 160, align: 'center' });
  doc.fontSize(9.5).font('Helvetica-Bold').fillColor(primaryColor)
    .text(quotation.quotationNumber, 400, y + 24, { width: 160, align: 'center' });
  doc.fontSize(7.5).font('Helvetica').fillColor(textDark)
    .text(`Date: ${formatDate(quotation.quotationDate)} | Valid to: ${formatDate(quotation.validUntil)}`, 400, y + 38, { width: 160, align: 'center' });

  y += 74;
  doc.moveTo(36, y).lineTo(560, y).strokeColor(borderColor).stroke();
  y += 10;

  // Customer Card
  const cust = quotation.customer || {};
  doc.rect(36, y, 524, 52).fillAndStroke(bgLight, borderColor);
  doc.fontSize(8).font('Helvetica-Bold').fillColor(goldColor).text('PREPARED FOR (CLIENT DETAILS):', 46, y + 6);
  doc.fontSize(9.5).font('Helvetica-Bold').fillColor(primaryColor).text(cust.name || 'Valued Client', 46, y + 18);
  doc.fontSize(8).font('Helvetica').fillColor(textDark)
    .text(`Phone: ${cust.phone || '—'}  |  Email: ${cust.email || '—'}  |  Location: ${cust.address || cust.city || 'Madhya Pradesh'}`, 46, y + 32);

  y += 62;

  // Items Table
  const tableHeaders = [
    { title: '#', width: 20, align: 'center' },
    { title: 'Fabrication Item & Material Specification', width: 234, align: 'left' },
    { title: 'Qty', width: 45, align: 'center' },
    { title: 'Unit Rate', width: 65, align: 'right' },
    { title: 'Material', width: 50, align: 'right' },
    { title: 'Labour', width: 45, align: 'right' },
    { title: 'Total (₹)', width: 65, align: 'right' },
  ];

  doc.rect(36, y, 524, 20).fillAndStroke(primaryColor, primaryColor);
  let curX = 36;
  tableHeaders.forEach((col) => {
    doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#FFFFFF')
      .text(col.title, curX + 2, y + 5, { width: col.width - 4, align: col.align });
    curX += col.width;
  });

  y += 20;

  const items = quotation.items || [];
  items.forEach((item, index) => {
    const rowBg = index % 2 === 0 ? '#FFFFFF' : bgLight;
    doc.rect(36, y, 524, 24).fillAndStroke(rowBg, borderColor);

    curX = 36;
    doc.fontSize(7.5).font('Helvetica').fillColor(textDark);

    // Index
    doc.text(String(index + 1), curX, y + 7, { width: 20, align: 'center' });
    curX += 20;

    // Item title & spec
    doc.font('Helvetica-Bold').text(item.title, curX + 4, y + 4, { width: 230, ellipsis: true });
    if (item.materialSpecification) {
      doc.font('Helvetica').fontSize(6.5).fillColor(textMuted)
        .text(`Spec: ${item.materialSpecification}`, curX + 4, y + 14, { width: 230, ellipsis: true });
    }
    curX += 234;

    doc.fontSize(7.5).font('Helvetica').fillColor(textDark);
    // Qty
    doc.text(`${item.quantity} ${item.unit || 'Nos'}`, curX, y + 7, { width: 45, align: 'center' });
    curX += 45;

    // Rate
    doc.text(money(item.unitPrice), curX, y + 7, { width: 65, align: 'right' });
    curX += 65;

    // Material Cost
    doc.text(money(item.materialCost), curX, y + 7, { width: 50, align: 'right' });
    curX += 50;

    // Labour Cost
    doc.text(money(item.labourCost), curX, y + 7, { width: 45, align: 'right' });
    curX += 45;

    // Total
    doc.font('Helvetica-Bold').text(money(item.total), curX, y + 7, { width: 65, align: 'right' });

    y += 24;
  });

  y += 8;

  // Totals Box
  const pSum = quotation.pricingSummary || {};
  const totalX = 320;
  const totalWidth = 240;
  let tY = y;

  const totalLines = [
    { label: 'Materials Subtotal:', val: money(pSum.materialSubtotal) },
    { label: 'Labour / Fabrication Charges:', val: money(pSum.labourSubtotal) },
    { label: 'Estimated Taxable Amount:', val: money(pSum.taxableAmount) },
    { label: 'GST (18% Estimated):', val: money(pSum.taxAmount) },
  ];

  totalLines.forEach((row) => {
    doc.fontSize(7.5).font('Helvetica').fillColor(textMuted).text(row.label, totalX, tY, { width: 140 });
    doc.font('Helvetica-Bold').fillColor(textDark).text(`₹ ${row.val}`, totalX + 140, tY, { width: 100, align: 'right' });
    tY += 13;
  });

  // Grand Total Box
  doc.rect(totalX, tY + 2, totalWidth, 24).fillAndStroke(primaryColor, primaryColor);
  doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#FFC629')
    .text('ESTIMATED TOTAL:', totalX + 8, tY + 8);
  doc.fontSize(11).font('Helvetica-Bold').fillColor('#FFFFFF')
    .text(`₹ ${money(pSum.estimatedTotal)}`, totalX + 105, tY + 7, { width: 125, align: 'right' });

  // Amount in Words
  y = tY + 34;
  doc.rect(36, y, 524, 20).fillAndStroke('#FEFCE8', '#FEF08A');
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(goldColor)
    .text('ESTIMATED AMOUNT IN WORDS: ', 44, y + 5, { continued: true })
    .font('Helvetica').fillColor(textDark)
    .text(pSum.amountInWords || 'Rupees Only');

  y += 28;

  // Terms & Payment stages
  doc.fontSize(7.5).font('Helvetica-Bold').fillColor(primaryColor).text('PAYMENT SCHEDULE & TERMS:', 36, y);
  y += 10;
  const terms = quotation.terms?.length ? quotation.terms : [
    '50% advance upon order placement for steel/metal procurement.',
    '40% upon fabrication completion before dispatch.',
    '10% upon installation handover.',
  ];

  terms.slice(0, 4).forEach((t) => {
    doc.fontSize(6.5).font('Helvetica').fillColor(textMuted).text(`• ${t}`, 36, y, { width: 340 });
    y += 9;
  });

  const sigBoxY = y - 30;
  doc.fontSize(7).font('Helvetica-Bold').fillColor(primaryColor)
    .text('For VISHWAKARMA ENGINEER WORKSHOP', 400, sigBoxY, { width: 160, align: 'center' });
  doc.fontSize(6.5).font('Helvetica').fillColor(textMuted)
    .text('(Estimator / Authorized Signatory)', 400, sigBoxY + 32, { width: 160, align: 'center' });
  doc.moveTo(410, sigBoxY + 30).lineTo(550, sigBoxY + 30).strokeColor(borderColor).stroke();

  doc.fontSize(8).font('Helvetica-Bold').fillColor(goldColor)
    .text('Ready to proceed? Contact us at +91 98260 12345 or visit our workshop to confirm order.', 36, 800, { width: 524, align: 'center' });

  doc.end();
}

export default generateQuotationPDF;
