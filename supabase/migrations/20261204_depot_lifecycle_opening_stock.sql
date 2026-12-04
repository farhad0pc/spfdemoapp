-- =============================================================================
-- Milestone v3.0.6 — Clean Depot Lifecycle Events & Opening Stock Doc Tracking
-- Additive extension of public.depot_transactions for:
--   OPENING_STOCK, CATALOG_CREATED, CATALOG_UPDATED, and receipt_document_url
-- =============================================================================

BEGIN;

-- 1. Add optional physical receipt document URL (WebP photo or PDF)
ALTER TABLE public.depot_transactions
  ADD COLUMN IF NOT EXISTS receipt_document_url TEXT;

-- 2. Extend movement_type CHECK constraint additively (preserving all historical types)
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
      'CATALOG_UPDATED'
    ));

-- 3. Rebuild has_missing_docs generated column:
--    - CATALOG_MODIFICATION / CATALOG_CREATED / CATALOG_UPDATED -> FALSE
--    - OPENING_STOCK -> TRUE when both receipt_document_url and irsaliye_number are empty
--    - INBOUND_RECEIPT & OUTBOUND_HANDOVER -> existing compliance rules preserved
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

  expr := 'CASE WHEN movement_type IN (''CATALOG_MODIFICATION'', ''CATALOG_CREATED'', ''CATALOG_UPDATED'') THEN FALSE';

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

-- 4. Allow PDF receipts alongside WebP/JPEG/PNG in inventory-media bucket (when present)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'inventory-media') THEN
    UPDATE storage.buckets
    SET allowed_mime_types = ARRAY['image/webp', 'image/jpeg', 'image/png', 'application/pdf']
    WHERE id = 'inventory-media';
  END IF;
EXCEPTION
  WHEN undefined_table OR insufficient_privilege THEN
    NULL;
END $$;

COMMIT;
