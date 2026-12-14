import { COMPANY } from '@/data/company';
import { NATIONS } from '@/data/options';
import { planOf } from './finance';
import { saveFile } from './save';
import { todayISO } from './dates';

const workerColumns = [
  ['ID', (w) => w.id], ['Record', (w) => ({ sample: 'SAMPLE', entered: 'Unverified', verified: 'Verified by admin' })[w.record]],
  ['Name', (w) => w.name], ['Nationality', (w) => NATIONS[w.nationality].label], ['Age', (w) => Number(w.age)], ['Gender', (w) => w.gender],
  ['Passport', (w) => w.passport], ['Iqama', (w) => w.iqama], ['Iqama expiry', (w) => w.iqamaExpiry], ['Mobile', (w) => w.mobile],
  ['Location', (w) => w.location], ['Home address', (w) => w.homeAddress], ['Current employer', (w) => w.employer],
  ['Previous employer', (w) => w.previousEmployer], ['Home employer', (w) => w.homeEmployer], ['Job title', (w) => w.jobTitle],
  ['Employment status', (w) => w.employmentStatus], ['Kafala status', (w) => w.kafalaStatus], ['Transfer date', (w) => w.transferDate],
  ['Contract start', (w) => w.contractStart], ['Contract expiry', (w) => w.contractExpiry],
  ['Kafala amount (SAR)', (w) => Number(w.amount)], ['Months', (w, p) => p.months], ['Final installment (SAR)', (w, p) => p.final],
  ['Paid by company (SAR)', (w, p) => p.paid], ['Remaining (SAR)', (w, p) => p.remaining], ['Payable by worker (SAR)', () => 0],
];

function sheet(name, header, rows) {
  const cell = (v) => (v === '' || v == null ? null : { value: v, type: typeof v === 'number' ? Number : String });
  return {
    sheet: name,
    data: [header.map((h) => ({ value: h, fontWeight: 'bold', backgroundColor: '#0b4d36', textColor: '#ffffff' })), ...rows.map((r) => r.map(cell))],
    columns: header.map((h) => ({ width: Math.max(14, h.length + 2) })),
    stickyRowsCount: 1,
  };
}

export async function exportExcel(db, workers = db.workers) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const ids = new Set(workers.map((w) => w.id));
  const name = (id) => db.workers.find((w) => w.id === id)?.name ?? id;
  const blob = await writeXlsxFile([
    sheet('Workers', workerColumns.map((c) => c[0]), workers.map((w) => { const p = planOf(db, w); return workerColumns.map((c) => c[1](w, p)); })),
    sheet('Payments', ['Date', 'Worker ID', 'Worker', 'Amount (SAR)', 'Method', 'Reference', 'Note'],
      db.payments.filter((p) => ids.has(p.workerId)).map((p) => [p.date, p.workerId, name(p.workerId), Number(p.amount), p.method, p.reference, p.note])),
    sheet('Company expenses', ['Date', 'Worker ID', 'Worker', 'Category', 'Amount (SAR)', 'Status', 'Note'],
      db.expenses.filter((x) => ids.has(x.workerId)).map((x) => [x.date, x.workerId, name(x.workerId), x.category, Number(x.amount), x.status, x.note])),
  ]).toBlob();
  await saveFile(blob, `workforce-report-${todayISO()}.xlsx`);
}

// PDF reports are produced in English: the built-in PDF fonts cannot shape Arabic.
const latin = (v) => String(v ?? '').replace(/[^\x20-\x7E]/g, '?') || '-';
const sar = (v) => `SAR ${Number(v).toLocaleString('en-US')}`;

async function newPdf(title, orientation) {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');
  const doc = new jsPDF({ orientation });
  doc.setFontSize(13); doc.text(COMPANY.name, 14, 15);
  doc.setFontSize(9); doc.text(`${COMPANY.type}  |  Unified National Number ${COMPANY.unifiedNumber}`, 14, 21);
  doc.text(`${title}  |  Generated ${todayISO()}  |  Internal record, not an official government document`, 14, 27);
  const table = (opts) => autoTable(doc, { startY: (doc.lastAutoTable?.finalY ?? 27) + 6, styles: { fontSize: 8 }, headStyles: { fillColor: [11, 77, 54] }, ...opts });
  return { doc, table };
}

export async function exportPdf(db, workers = db.workers) {
  const { doc, table } = await newPdf('Worker report', 'landscape');
  table({
    head: [['ID', 'Name', 'Nationality', 'Iqama', 'Iqama expiry', 'Job', 'Kafala', 'Amount', 'Months', 'Paid', 'Remaining', 'Record']],
    body: workers.map((w) => { const p = planOf(db, w); return [w.id, w.name, NATIONS[w.nationality].label, w.iqama, w.iqamaExpiry, w.jobTitle, w.kafalaStatus,
      sar(p.amount), p.months, sar(p.paid), sar(p.remaining), w.record === 'verified' ? 'Verified' : w.record === 'sample' ? 'SAMPLE' : 'Unverified'].map(latin); }),
  });
  await saveFile(doc.output('blob'), `workers-${todayISO()}.pdf`);
}

export async function exportProfilePdf(db, w) {
  const { doc, table } = await newPdf(`Worker profile ${w.id}${w.record === 'sample' ? ' (SAMPLE DATA)' : ''}`, 'portrait');
  const p = planOf(db, w);
  table({ head: [['Field', 'Value']], body: workerColumns.map(([h, f]) => [h, latin(f(w, p))]) });
  if (p.months) table({ head: [['Installment', 'Amount', 'Paid', 'Status']], body: p.schedule.map((s) => [s.n, sar(s.amount), sar(s.covered), s.status]) });
  await saveFile(doc.output('blob'), `profile-${w.id}.pdf`);
}
