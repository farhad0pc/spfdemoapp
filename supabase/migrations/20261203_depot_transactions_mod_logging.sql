-- =============================================================================
-- Milestone v3.0.1 — Depot Trial Readiness: Extend public.depot_transactions
-- Adds CATALOG_MODIFICATION audit logging with zero new tables & zero doc bleed
-- =============================================================================

BEGIN;

-- 1. Add additive modification-tracking columns
ALTER TABLE public.depot_transactions
  ADD COLUMN IF NOT EXISTS actor_name TEXT,
  ADD COLUMN IF NOT EXISTS changed_fields JSONB NOT NULL DEFAULT '{}'::jsonb;

-- 2. Explicitly drop known constraint names + sweep any legacy check constraints
ALTER TABLE public.depot_transactions
  DROP CONSTRAINT IF EXISTS depot_transactions_movement_type_check,
  DROP CONSTRAINT IF EXISTS depot_transactions_quantity_check;

DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.depot_transactions'::regclass
      AND c.contype = 'c'
      AND (
        pg_get_constraintdef(c.oid) ILIKE '%movement_type%'
        OR pg_get_constraintdef(c.oid) ILIKE '%quantity%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.depot_transactions DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
  END LOOP;
END $$;

ALTER TABLE public.depot_transactions
  ADD CONSTRAINT depot_transactions_movement_type_check
    CHECK (movement_type IN (
      'INBOUND_RECEIPT',
      'OUTBOUND_HANDOVER',
      'STOCK_ADJUSTMENT',
      'AFTERSALES_RETURN',
      'CATALOG_MODIFICATION'
    )),
  ADD CONSTRAINT depot_transactions_quantity_check
    CHECK (quantity >= 0);

-- 3. Rebuild has_missing_docs generated column so CATALOG_MODIFICATION never triggers alerts
DO $$
DECLARE
  has_req_col BOOLEAN;
  has_irs_col BOOLEAN;
  has_inv_col BOOLEAN;
  has_bld_col BOOLEAN;
  expr TEXT;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'depot_transactions' AND column_name = 'requisition_id'
  ) INTO has_req_col;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'depot_transactions' AND column_name = 'irsaliye_number'
  ) INTO has_irs_col;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'depot_transactions' AND column_name = 'invoice_number'
  ) INTO has_inv_col;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'depot_transactions' AND column_name = 'target_building_id'
  ) INTO has_bld_col;

  ALTER TABLE public.depot_transactions DROP COLUMN IF EXISTS has_missing_docs;

  expr := 'CASE WHEN movement_type = ''CATALOG_MODIFICATION'' THEN FALSE';

  IF has_irs_col AND has_inv_col THEN
    expr := expr || ' WHEN movement_type = ''INBOUND_RECEIPT'' THEN (COALESCE(NULLIF(TRIM(irsaliye_number), ''''), NULL) IS NULL OR COALESCE(NULLIF(TRIM(invoice_number), ''''), NULL) IS NULL)';
  ELSIF has_irs_col AND has_req_col THEN
    expr := expr || ' WHEN movement_type = ''INBOUND_RECEIPT'' THEN (requisition_id IS NULL OR COALESCE(NULLIF(TRIM(irsaliye_number), ''''), NULL) IS NULL)';
  ELSIF has_irs_col THEN
    expr := expr || ' WHEN movement_type = ''INBOUND_RECEIPT'' THEN (COALESCE(NULLIF(TRIM(irsaliye_number), ''''), NULL) IS NULL)';
  END IF;

  IF has_bld_col THEN
    expr := expr || ' WHEN movement_type = ''OUTBOUND_HANDOVER'' THEN (COALESCE(NULLIF(TRIM(target_building_id), ''''), NULL) IS NULL)';
  END IF;

  expr := expr || ' ELSE FALSE END';

  EXECUTE format(
    'ALTER TABLE public.depot_transactions ADD COLUMN has_missing_docs BOOLEAN GENERATED ALWAYS AS (%s) STORED',
    expr
  );
END $$;

-- 4. Index for fast Hero Banner "Last Inventory Modification" & Monitoring & Reports filtering
CREATE INDEX IF NOT EXISTS idx_depot_transactions_type_created
  ON public.depot_transactions (movement_type, created_at DESC);

COMMIT;
