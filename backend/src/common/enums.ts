/**
 * The single place where API wire strings (exactly what the frontend uses today) are mapped to
 * Prisma enum identifiers (which cannot contain spaces). Everything else imports from here.
 */
import type {
  EmploymentStatus,
  ExpenseCategory,
  ExpenseStatus,
  Gender,
  KafalaStatus,
  PaymentMethod,
  RecordStatus,
} from '../generated/prisma/enums.js';

/** Prisma identifier -> wire string, one table per enum. */
const MAPS = {
  method: {
    BankTransfer: 'Bank transfer',
    SADAD: 'SADAD',
    Cheque: 'Cheque',
    Cash: 'Cash',
  },
  category: {
    GovernmentFee: 'Government fee',
    IqamaRenewal: 'Iqama renewal',
    WorkPermit: 'Work permit',
    MedicalInsurance: 'Medical insurance',
    Other: 'Other expense',
  },
  kafalaStatus: {
    Active: 'Active',
    Pending: 'Pending',
    Expired: 'Expired',
    Completed: 'Completed',
  },
  employmentStatus: {
    Active: 'Active',
    Pending: 'Pending',
    Expired: 'Expired',
  },
  gender: { Male: 'Male', Female: 'Female' },
  record: { sample: 'sample', entered: 'entered', verified: 'verified' },
  expenseStatus: { Paid: 'Paid', Planned: 'Planned' },
} as const;

// Compile-time guarantee that each table covers exactly the Prisma enum (no missing / extra keys).
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export const _ENUM_MAPS_COMPLETE: [
  Exact<keyof (typeof MAPS)['method'], PaymentMethod>,
  Exact<keyof (typeof MAPS)['category'], ExpenseCategory>,
  Exact<keyof (typeof MAPS)['kafalaStatus'], KafalaStatus>,
  Exact<keyof (typeof MAPS)['employmentStatus'], EmploymentStatus>,
  Exact<keyof (typeof MAPS)['gender'], Gender>,
  Exact<keyof (typeof MAPS)['record'], RecordStatus>,
  Exact<keyof (typeof MAPS)['expenseStatus'], ExpenseStatus>,
] = [true, true, true, true, true, true, true];

type Maps = typeof MAPS;
export type WireKind = keyof Maps;
/** Wire string type for an enum kind, e.g. Wire<'method'> = 'Bank transfer' | 'SADAD' | … */
export type Wire<K extends WireKind> = Maps[K][keyof Maps[K]];
/** Prisma identifier type for an enum kind, e.g. Db<'method'> = PaymentMethod. */
export type Db<K extends WireKind> = keyof Maps[K];

const kinds = Object.keys(MAPS) as WireKind[];

/** The allowed wire values per kind, in display order (use these in DTO @IsIn validators). */
export const WIRE = Object.fromEntries(
  kinds.map((k) => [k, Object.values(MAPS[k])]),
) as unknown as {
  [K in WireKind]: Wire<K>[];
};

/** Prisma enum identifier -> wire string. `toWire.method('BankTransfer') === 'Bank transfer'`. */
export const toWire = Object.fromEntries(
  kinds.map((kind) => {
    const there = MAPS[kind] as Record<string, string>;
    return [
      kind,
      (value: string) => {
        const w = there[value];
        if (w === undefined)
          throw new Error(`Unknown ${kind} value: ${String(value)}`);
        return w;
      },
    ];
  }),
) as unknown as { [K in WireKind]: (value: Db<K>) => Wire<K> };

/** Wire string -> Prisma enum identifier. Throws on unknown values (validate with WIRE first). */
export const fromWire = Object.fromEntries(
  kinds.map((kind) => {
    const back = Object.fromEntries(
      Object.entries(MAPS[kind]).map(([db, wire]) => [wire, db]),
    );
    return [
      kind,
      (value: string) => {
        const db = back[value];
        if (db === undefined)
          throw new Error(`Unknown ${kind} wire value: ${value}`);
        return db;
      },
    ];
  }),
) as unknown as { [K in WireKind]: (value: string) => Db<K> };
