import type { Worker } from '../generated/prisma/client.js';
import { toWire } from '../common/enums.js';
import type { Plan } from '../finance/plan.js';

export type IqamaStatus = 'Valid' | 'Expiring soon' | 'Expired';

/** A worker row with the relations the DTO needs (no photo bytes: presence only). */
export type WorkerRow = Worker & {
  verifiedBy: { id: string; fullName: string } | null;
  photo: { workerId: string } | null;
};

export const ymd = (d: Date): string => d.toISOString().slice(0, 10);

export function iqamaStatusOf(expiry: string, today: string, alertDays: number): IqamaStatus {
  const days = Math.round((Date.parse(expiry) - Date.parse(today)) / 86400000);
  return days < 0 ? 'Expired' : days <= alertDays ? 'Expiring soon' : 'Valid';
}

/** The editable fields in wire form; also the shape diffed for audit rows. */
export function toWorkerFields(w: Worker) {
  return {
    name: w.name,
    nationality: w.nationalityCode,
    age: w.age,
    gender: toWire.gender(w.gender),
    passport: w.passport,
    iqama: w.iqama,
    iqamaExpiry: ymd(w.iqamaExpiry),
    mobile: w.mobile,
    location: w.location,
    homeAddress: w.homeAddress,
    employer: w.employer,
    previousEmployer: w.previousEmployer,
    homeEmployer: w.homeEmployer,
    jobTitle: w.jobTitle,
    employmentStatus: toWire.employmentStatus(w.employmentStatus),
    kafalaStatus: toWire.kafalaStatus(w.kafalaStatus),
    transferDate: w.transferDate ? ymd(w.transferDate) : null,
    contractStart: ymd(w.contractStart),
    contractExpiry: ymd(w.contractExpiry),
    amount: w.amount.toNumber(),
    record: toWire.record(w.recordStatus),
  };
}

export const TRACKED_FIELDS = Object.keys(toWorkerFields({
  amount: { toNumber: () => 0 },
  gender: 'Male',
  employmentStatus: 'Active',
  kafalaStatus: 'Active',
  recordStatus: 'entered',
  iqamaExpiry: new Date(0),
  contractStart: new Date(0),
  contractExpiry: new Date(0),
  transferDate: null,
} as unknown as Worker));

export function toWorkerDto(
  w: WorkerRow,
  plan: Plan,
  ctx: { today: string; alertDays: number },
  opts: { schedule: boolean } = { schedule: true },
) {
  const f = toWorkerFields(w);
  const { schedule: _schedule, ...planNoSchedule } = plan;
  return {
    id: w.id,
    code: w.code,
    ...f,
    verifiedAt: w.verifiedAt ? w.verifiedAt.toISOString() : null,
    verifiedBy: w.verifiedBy ? { id: w.verifiedBy.id, fullName: w.verifiedBy.fullName } : null,
    archivedAt: w.archivedAt ? w.archivedAt.toISOString() : null,
    photoUrl: w.photo ? `/api/v1/workers/${w.id}/photo?v=${w.updatedAt.getTime()}` : null,
    iqamaStatus: iqamaStatusOf(f.iqamaExpiry, ctx.today, ctx.alertDays),
    plan: opts.schedule ? plan : planNoSchedule,
  };
}
