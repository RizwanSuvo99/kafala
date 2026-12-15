/**
 * v1 = the browser app's backup / localStorage shape (`{ version: 1, workers, payments, expenses }`, see
 * data/seed.js and app/settings/page.js). Maps it onto the v2 import shape; validation happens afterwards on
 * the v2 shape, so this only renames fields and fills v2-only ones.
 *
 * - worker `id` (W01…) becomes `code`; `photo: ''` becomes null; a missing `record` becomes 'entered'.
 * - method / category / status strings already are wire strings and pass through unchanged.
 * - the old payment / expense id goes into `note` only when the note is empty.
 * - v1 has no archive / void / delete: everything is imported as live. v1 has no company or settings.
 */
type Row = Record<string, unknown>;

export interface V1Input {
  version: 1;
  workers: unknown[];
  payments: unknown[];
  expenses: unknown[];
}

/** The v2-shaped (still unvalidated) records mapV1 produces. */
export interface MappedPayload {
  version: number;
  company?: unknown;
  settings?: unknown;
  workers: unknown[];
  payments: unknown[];
  expenses: unknown[];
}

const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** v2 field name -> v1 field name, so problems point at the field the v1 file actually has. */
export const V1_FIELD_NAMES: Record<'workers' | 'payments' | 'expenses', Record<string, string>> = {
  workers: { code: 'id' },
  payments: {},
  expenses: {},
};

function withOldId(r: Row): Row {
  const { id, ...rest } = r;
  const note = blank(r.note) && typeof id === 'string' && id.trim() ? `v1 id: ${id.trim()}` : r.note;
  return { ...rest, note };
}

export function mapV1(json: V1Input): MappedPayload {
  return {
    version: 1,
    workers: json.workers.map((w) => {
      if (!isRow(w)) return w;
      const { id, photo, record, ...rest } = w;
      return {
        ...rest,
        code: id,
        record: record === undefined || record === null || record === '' ? 'entered' : record,
        photo: blank(photo) ? null : photo,
        verifiedAt: null,
        archivedAt: null,
      };
    }),
    payments: json.payments.map((p) => (isRow(p) ? { ...withOldId(p), voidedAt: null, voidReason: null } : p)),
    expenses: json.expenses.map((x) => (isRow(x) ? { ...withOldId(x), deletedAt: null } : x)),
  };
}
