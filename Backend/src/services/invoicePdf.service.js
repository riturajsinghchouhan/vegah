import PDFDocument from 'pdfkit';

const inr = (n) => `Rs ${Number(n || 0).toFixed(2)}`;
const fmtDate = (d) =>
  d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '-';

/**
 * Streams a one-page A4 invoice straight to the response. Both the admin's
 * billing screen and the rider's own booking share this renderer so the two
 * documents can never drift apart.
 */
export const streamInvoicePdf = (invoice, res) => {
  const doc = new PDFDocument({ size: 'A4', margin: 50 });

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${(invoice.invoiceId || 'invoice').replace(/[^\w.-]/g, '_')}.pdf"`
  );
  doc.pipe(res);

  // An extension is billed by an invoice of its own, so it says which one it is
  // rather than looking like a second copy of the rental's invoice.
  const isExtension = String(invoice.part || '').startsWith('EXT');
  doc.fontSize(22).text(isExtension ? 'EXTENSION INVOICE' : 'INVOICE', { align: 'right' });
  doc.fontSize(10).fillColor('#555')
    .text(invoice.invoiceId || '', { align: 'right' })
    .text(fmtDate(invoice.date), { align: 'right' });

  doc.moveDown(2).fillColor('#000').fontSize(16).text(invoice.brandName || 'Vegah EV Rentals');
  doc.fontSize(10).fillColor('#555').text('Battery swapping & EV rentals');

  doc.moveDown(1.5).fillColor('#000').fontSize(11).text('Billed to');
  doc.fontSize(10).fillColor('#333').text(invoice.customerName || 'Customer');
  if (invoice.customerPhone) doc.text(invoice.customerPhone);
  if (invoice.customerEmail) doc.text(invoice.customerEmail);

  doc.moveDown(1);
  if (invoice.bookingId) doc.fillColor('#555').text(`Booking: ${invoice.bookingId}`);
  if (invoice.vehicleName) doc.text(`Vehicle: ${invoice.vehicleName}${invoice.plateNumber ? ` (${invoice.plateNumber})` : ''}`);
  // The window this document bills: the rental's own, or the stretch of time one
  // extension bought.
  if (invoice.rentalFrom && invoice.rentalTo) {
    doc.text(
      `Rental period: ${fmtDate(invoice.rentalFrom)} to ${fmtDate(invoice.rentalTo)}`
      + (invoice.rentalDays ? ` (${invoice.rentalDays} ${invoice.rentalDays === 1 ? 'day' : 'days'})` : '')
    );
  }
  doc.text(`Payment: ${invoice.paymentMethod || '-'}`);
  doc.text(`Status: ${invoice.status || '-'}`);

  doc.moveDown(1.5);
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const row = (label, value, bold = false) => {
    const y = doc.y;
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(11).fillColor('#000');
    doc.text(label, left, y);
    doc.text(value, left, y, { width: right - left, align: 'right' });
    doc.moveDown(0.6);
  };

  doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#ddd').stroke();
  doc.moveDown(0.8);

  const section = (title) => {
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#888').text(title.toUpperCase(), left, doc.y);
    doc.moveDown(0.4);
  };
  const rule = () => {
    doc.moveTo(left, doc.y).lineTo(right, doc.y).strokeColor('#ddd').stroke();
    doc.moveDown(0.8);
  };

  // Anything without a breakdown still prints as one rental row.
  const lineItems = Array.isArray(invoice.lineItems) && invoice.lineItems.length
    ? invoice.lineItems
    : [{ label: 'Rental charges', amount: invoice.baseAmount }];
  const deposit = Number(invoice.securityDeposit) || 0;
  const round2 = (n) => Math.round(n * 100) / 100;
  const taxable = round2(
    lineItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
    + (Number(invoice.serviceFee) || 0) + (Number(invoice.platformFee) || 0)
  );

  // Taxable charges first, then the tax on them, then the deposit on its own:
  // the deposit is refundable and never part of what GST is worked out on.
  section('Rental charges (taxable)');
  lineItems.forEach((item) => row(item.label || 'Rental charges', inr(item.amount)));
  if (invoice.serviceFee) row('Service fee', inr(invoice.serviceFee));
  if (invoice.platformFee) row('Platform fee', inr(invoice.platformFee));
  row('Taxable value', inr(taxable), true);
  row(`GST ${invoice.gstRate || ''}`.trim(), inr(invoice.taxAmount));
  if (deposit > 0) row('Rent + GST', inr(round2(taxable + (Number(invoice.taxAmount) || 0))), true);

  if (deposit > 0) {
    doc.moveDown(0.4);
    rule();
    section('Refundable (not taxable)');
    row(
      invoice.depositOutstanding ? 'Security deposit (no GST, refundable) - due' : 'Security deposit (no GST, refundable)',
      inr(deposit),
    );
  }

  rule();
  if (invoice.depositOutstanding && invoice.status !== 'Unpaid') {
    // Deposit deferred and not paid yet: what was paid is the rent, and the
    // deposit is shown as still to come.
    row('Total paid', inr(round2((Number(invoice.totalAmount) || 0) - deposit)), true);
    row('Security deposit due', inr(deposit), true);
  } else {
    row(invoice.status === 'Unpaid' ? 'Total due' : 'Total paid', inr(invoice.totalAmount), true);
  }

  doc.moveDown(3).font('Helvetica').fontSize(9).fillColor('#888')
    .text('This is a computer generated invoice and does not require a signature.', { align: 'center' });

  doc.end();
};
