BEGIN;
ALTER TABLE public.bills ADD COLUMN IF NOT EXISTS customer_name text;
CREATE SCHEMA IF NOT EXISTS arms_private;
REVOKE ALL ON SCHEMA arms_private FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS arms_private.bill_daily_counters (
  bill_date date PRIMARY KEY,
  last_number bigint NOT NULL CHECK (last_number > 0)
);
ALTER TABLE arms_private.bill_daily_counters ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION arms_private.assign_daily_bill_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, arms_private AS $$
DECLARE
  day_key date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  daily_number bigint;
BEGIN
  INSERT INTO arms_private.bill_daily_counters AS counter (bill_date, last_number)
  VALUES (day_key, 1)
  ON CONFLICT (bill_date) DO UPDATE SET last_number = counter.last_number + 1
  RETURNING last_number INTO daily_number;
  NEW.bill_number := 'ATYS-' || to_char(day_key, 'YYYYMMDD') || '-' || daily_number;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION arms_private.assign_daily_bill_number() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS assign_daily_bill_number ON public.bills;
CREATE TRIGGER assign_daily_bill_number BEFORE INSERT ON public.bills
FOR EACH ROW EXECUTE FUNCTION arms_private.assign_daily_bill_number();
COMMIT;
