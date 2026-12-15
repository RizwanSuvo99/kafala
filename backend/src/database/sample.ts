import type { Prisma } from '../generated/prisma/client.js';
import { fromWire } from '../common/enums.js';
import { buildSample } from './sample-data.js';

const d = (s: string) => new Date(`${s}T00:00:00Z`);

/**
 * Loads the invented sample dataset (20 workers, 41 payments, 5 expenses) on an open transaction.
 * Used by the seed CLI (prisma/seed.ts seedSample) and POST /admin/sample-reset. Rejects if any worker exists.
 */
export async function loadSample(tx: Prisma.TransactionClient): Promise<void> {
  const sample = buildSample();
  if ((await tx.worker.count()) > 0) throw new Error('seedSample: workers already exist; refusing to load sample data.');
  const ids = new Map<string, string>();
  for (const w of sample.workers) {
    const row = await tx.worker.create({
      data: {
        code: w.code,
        name: w.name,
        nationalityCode: w.nationality,
        age: w.age,
        gender: fromWire.gender(w.gender),
        passport: w.passport,
        iqama: w.iqama,
        iqamaExpiry: d(w.iqamaExpiry),
        mobile: w.mobile,
        location: w.location,
        homeAddress: w.homeAddress,
        employer: w.employer,
        previousEmployer: w.previousEmployer,
        homeEmployer: w.homeEmployer,
        jobTitle: w.jobTitle,
        employmentStatus: fromWire.employmentStatus(w.employmentStatus),
        kafalaStatus: fromWire.kafalaStatus(w.kafalaStatus),
        transferDate: w.transferDate ? d(w.transferDate) : null,
        contractStart: d(w.contractStart),
        contractExpiry: d(w.contractExpiry),
        amount: w.amount,
        recordStatus: fromWire.record('sample'),
      },
    });
    ids.set(w.code, row.id);
  }
  // Codes were set explicitly (W01-W20); make the next generated one W21.
  await tx.$executeRaw`SELECT setval('worker_code_seq', ${sample.workers.length}::bigint, true)`;
  for (const p of sample.payments) {
    await tx.payment.create({
      data: {
        workerId: ids.get(p.workerCode)!,
        amount: p.amount,
        paidOn: d(p.date),
        method: fromWire.method(p.method),
        reference: p.reference,
        note: p.note,
      },
    });
  }
  for (const x of sample.expenses) {
    await tx.expense.create({
      data: {
        workerId: ids.get(x.workerCode)!,
        category: fromWire.category(x.category),
        amount: x.amount,
        incurredOn: d(x.date),
        status: fromWire.expenseStatus(x.status),
        note: x.note,
      },
    });
  }
}
