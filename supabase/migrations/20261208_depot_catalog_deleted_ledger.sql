-- =============================================================================
-- Milestone v3.0.8 — Ledger-Visible Hard-Delete (CATALOG_DELETED)
-- Makes depot_transactions.catalog_item_id nullable and adds 'CATALOG_DELETED'
-- to depot_transactions_movement_type_check with zero false doc alerts.
-- =============================================================================

BEGIN;

-- 1. Allow catalog_item_id to be NULL for standalone CATALOG_DELETED ledger records
ALTER TABLE public.depot_transactions
  ALTER COLUMN catalog_item_id DROP NOT NULL;

-- 2. Extend movement_type CHECK constraint additively to include 'CATALOG_DELETED'
ALTER TABLE public.depot_transactions
  DROP CONSTRAINT IF EXISTS depot_transactions_movement_type_check;

DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.depot_transactions'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%movement_type%'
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
      'CATALOG_MODIFICATION',
      'OPENING_STOCK',
      'CATALOG_CREATED',
      'CATALOG_UPDATED',
      'CATALOG_DELETED'
    ));

-- 3. Rebuild has_missing_docs generated column so CATALOG_DELETED always evaluates to FALSE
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

  expr := 'CASE WHEN movement_type IN (''CATALOG_MODIFICATION'', ''CATALOG_CREATED'', ''CATALOG_UPDATED'', ''CATALOG_DELETED'') THEN FALSE';

  IF has_irs_col THEN
    expr := expr || ' WHEN movement_type = ''OPENING_STOCK'' THEN (COALESCE(NULLIF(TRIM(receipt_document_url), ''''), NULL) IS NULL AND COALESCE(NULLIF(TRIM(irsaliye_number), ''''), NULL) IS NULL)';
  ELSE
    expr := expr || ' WHEN movement_type = ''OPENING_STOCK'' THEN (COALESCE(NULLIF(TRIM(receipt_document_url), ''''), NULL) IS NULL)';
  END IF;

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

COMMIT;
