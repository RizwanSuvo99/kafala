import { NATIONS } from '@/data/options';
import { api } from './api';
import { saveFile } from './save';
import { todayISO } from './dates';

const workerColumns = [
  ['ID', (w) => w.code], ['Record', (w) => ({ sample: 'SAMPLE', entered: 'Unverified', verified: 'Verified by admin' })[w.record]],
  ['Name', (w) => w.name], ['Nationality', (w) => (NATIONS[w.nationality]?.label ?? w.nationality)], ['Age', (w) => Number(w.age)], ['Gender', (w) => w.gender],
  ['Passport', (w) => w.passport], ['Iqama', (w) => w.iqama], ['Iqama expiry', (w) => w.iqamaExpiry], ['Mobile', (w) => w.mobile],
  ['Location', (w) => w.location], ['Home address', (w) => w.homeAddress], ['Current employer', (w) => w.employer],
  ['Previous employer', (w) => w.previousEmployer], ['Home employer', (w) => w.homeEmployer], ['Job title', (w) => w.jobTitle],
  ['Employment status', (w) => w.employmentStatus], ['Kafala status', (w) => w.kafalaStatus], ['Transfer date', (w) => w.transferDate],
  ['Contract start', (w) => w.contractStart], ['Contract expiry', (w) => w.contractExpiry],
  ['Kafala amount (SAR)', (w) => Number(w.amount)], ['Months', (w) => w.plan.months], ['Final installment (SAR)', (w) => w.plan.final],
  ['Paid by company (SAR)', (w) => w.plan.paid], ['Remaining (SAR)', (w) => w.plan.remaining], ['Payable by worker (SAR)', () => 0],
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

/** Excel export from the `/reports/export-data` payload. Payments and expenses are matched to workers by workerId (uuid). */
export async function exportExcel({ workers, payments, expenses }) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const byId = new Map(workers.map((w) => [w.id, w]));
  const code = (id) => byId.get(id)?.code ?? id;
  const name = (id) => byId.get(id)?.name ?? id;
  const blob = await writeXlsxFile([
    sheet('Workers', workerColumns.map((c) => c[0]), workers.map((w) => workerColumns.map((c) => c[1](w)))),
    sheet('Payments', ['Date', 'Worker ID', 'Worker', 'Amount (SAR)', 'Method', 'Reference', 'Note'],
      payments.filter((p) => byId.has(p.workerId)).map((p) => [p.date, code(p.workerId), name(p.workerId), Number(p.amount), p.method, p.reference, p.note])),
    sheet('Company expenses', ['Date', 'Worker ID', 'Worker', 'Category', 'Amount (SAR)', 'Status', 'Note'],
      expenses.filter((x) => byId.has(x.workerId)).map((x) => [x.date, code(x.workerId), name(x.workerId), x.category, Number(x.amount), x.status, x.note])),
  ]).toBlob();
  await saveFile(blob, `workforce-report-${todayISO()}.xlsx`);
}

// PDF reports are produced in English: the built-in PDF fonts cannot shape Arabic.
const latin = (v) => String(v ?? '').replace(/[^\x20-\x7E]/g, '?') || '-';
const sar = (v) => `SAR ${Number(v).toLocaleString('en-US')}`;

async function newPdf(title, orientation, company) {
  const { jsPDF } = await import('jspdf');
  const { default: autoTable } = await import('jspdf-autotable');
  const doc = new jsPDF({ orientation });
  doc.setFontSize(13); doc.text(latin(company?.name), 14, 15);
  doc.setFontSize(9); doc.text(`${latin(company?.type)}  |  Unified National Number ${latin(company?.unifiedNumber)}`, 14, 21);
  doc.text(`${title}  |  Generated ${todayISO()}  |  Internal record, not an official government document`, 14, 27);
  const table = (opts) => autoTable(doc, { startY: (doc.lastAutoTable?.finalY ?? 27) + 6, styles: { fontSize: 8 }, headStyles: { fillColor: [11, 77, 54] }, ...opts });
  return { doc, table };
}

export async function exportPdf({ company, workers }) {
  const { doc, table } = await newPdf('Worker report', 'landscape', company);
  table({
    head: [['ID', 'Name', 'Nationality', 'Iqama', 'Iqama expiry', 'Job', 'Kafala', 'Amount', 'Months', 'Paid', 'Remaining', 'Record']],
    body: workers.map((w) => [w.code, w.name, NATIONS[w.nationality]?.label ?? w.nationality, w.iqama, w.iqamaExpiry, w.jobTitle, w.kafalaStatus,
      sar(w.plan.amount), w.plan.months, sar(w.plan.paid), sar(w.plan.remaining), w.record === 'verified' ? 'Verified' : w.record === 'sample' ? 'SAMPLE' : 'Unverified'].map(latin)),
  });
  await saveFile(doc.output('blob'), `workers-${todayISO()}.pdf`);
}

const PHOTO_PATH = /^\/api\/v1\/workers\/[\w-]+\/photo(\?[\w=&.-]*)?$/;
const IMAGE_FORMATS = { 'image/jpeg': 'JPEG', 'image/png': 'PNG', 'image/webp': 'WEBP' };
const toDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

/** The worker photo as `{dataUrl, format}`, fetched with the session (the PDF never gets the URL). Null if absent or unreadable. */
async function photoOf(w) {
  if (!PHOTO_PATH.test(w.photoUrl ?? '')) return null;
  try {
    const blob = await api.blob(w.photoUrl.replace(/^\/api\/v1/, ''));
    const format = IMAGE_FORMATS[blob.type];
    return format ? { dataUrl: await toDataUrl(blob), format } : null;
  } catch { return null; }
}

export async function exportProfilePdf(w, { company } = {}) {
  const { doc, table } = await newPdf(`Worker profile ${w.code}${w.record === 'sample' ? ' (SAMPLE DATA)' : ''}`, 'portrait', company);
  const photo = await photoOf(w);
  if (photo) doc.addImage(photo.dataUrl, photo.format, 160, 8, 36, 36);
  table({ head: [['Field', 'Value']], body: workerColumns.map(([h, f]) => [h, latin(f(w))]) });
  if (w.plan.months) table({ head: [['Installment', 'Amount', 'Paid', 'Status']], body: w.plan.schedule.map((s) => [s.n, sar(s.amount), sar(s.covered), s.status]) });
  await saveFile(doc.output('blob'), `profile-${w.code}.pdf`);
}
