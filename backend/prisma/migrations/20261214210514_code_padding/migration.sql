-- Hand-written: lpad() truncates (lpad('123', 2) = '12'), so the init defaults would have turned
-- W123 into W12. next_code() pads to at least `width` digits and never truncates:
-- next_code('W', 'worker_code_seq', 2) -> W01 … W99, W100 …; P000001 …; X000001 …
CREATE FUNCTION "next_code"(prefix text, seq regclass, width integer) RETURNS text
  LANGUAGE sql VOLATILE
  AS $$ SELECT prefix || lpad(n::text, greatest(width, length(n::text)), '0') FROM (SELECT nextval(seq) AS n) s $$;

-- AlterTable
ALTER TABLE "expenses" ALTER COLUMN "code" SET DEFAULT next_code('X'::text, 'expense_code_seq'::regclass, 6);

-- AlterTable
ALTER TABLE "payments" ALTER COLUMN "code" SET DEFAULT next_code('P'::text, 'payment_code_seq'::regclass, 6);

-- AlterTable
ALTER TABLE "workers" ALTER COLUMN "code" SET DEFAULT next_code('W'::text, 'worker_code_seq'::regclass, 2);
