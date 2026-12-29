-- =============================================================================
-- Milestone v3.3.0 — Unified Purchasing Workspace, Item Lifecycle & Governance
-- Strictly Additive & Idempotent Migration (Zero Impact on Live Depot/Catalog)
-- =============================================================================

-- 1. Dynamic pg_attribute inspection of public.inventory_catalog(item_id)
--    Ensures public.purchase_requisitions.catalog_item_id exists with matching
--    type (nullable) and has an ON DELETE SET NULL foreign key to item_id.
DO $$
DECLARE
  v_item_id_type TEXT;
  v_col_exists   BOOLEAN;
  v_fk_exists    BOOLEAN;
BEGIN
  SELECT format_type(a.atttypid, a.atttypmod)
    INTO v_item_id_type
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND c.relname = 'inventory_catalog'
     AND a.attname = 'item_id'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  IF v_item_id_type IS NULL THEN
    RAISE EXCEPTION 'public.inventory_catalog.item_id not found; aborting migration.';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_attribute a
      JOIN pg_class c ON c.oid = a.attrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public'
       AND c.relname = 'purchase_requisitions'
       AND a.attname = 'catalog_item_id'
       AND a.attnum > 0
       AND NOT a.attisdropped
  ) INTO v_col_exists;

  IF NOT v_col_exists THEN
    EXECUTE format(
      'ALTER TABLE public.purchase_requisitions ADD COLUMN catalog_item_id %s',
      v_item_id_type
    );
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
     WHERE nsp.nspname = 'public'
       AND rel.relname = 'purchase_requisitions'
       AND con.contype = 'f'
       AND con.confrelid = 'public.inventory_catalog'::regclass
  ) INTO v_fk_exists;

  IF NOT v_fk_exists THEN
    EXECUTE '
      ALTER TABLE public.purchase_requisitions
        ADD CONSTRAINT fk_purchase_requisitions_catalog_item
        FOREIGN KEY (catalog_item_id)
        REFERENCES public.inventory_catalog(item_id)
        ON DELETE SET NULL
    ';
  END IF;
END $$;

-- 2. Strictly additive nullable Purchasing & Lineage columns on purchase_requisitions
ALTER TABLE public.purchase_requisitions
  ADD COLUMN IF NOT EXISTS supplier_name TEXT,
  ADD COLUMN IF NOT EXISTS supplier_quote_currency TEXT,
  ADD COLUMN IF NOT EXISTS lead_time_days INTEGER,
  ADD COLUMN IF NOT EXISTS urgency_level TEXT,
  ADD COLUMN IF NOT EXISTS requester_department TEXT,
  ADD COLUMN IF NOT EXISTS cloned_from_ticket_id TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- 3. Strictly additive nullable origin_requisition_id on depot_transactions
--    Zero impact on existing Depot writes or GENERATED ALWAYS has_missing_docs.
ALTER TABLE public.depot_transactions
  ADD COLUMN IF NOT EXISTS origin_requisition_id TEXT;

-- 4. Non-blocking relational & timeline indexes (aligned to live column names)
CREATE INDEX IF NOT EXISTS idx_purchase_requisitions_catalog_item_id
  ON public.purchase_requisitions (catalog_item_id);

CREATE INDEX IF NOT EXISTS idx_purchase_requisitions_live_status_created
  ON public.purchase_requisitions (live_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_purchase_requisitions_supplier_name
  ON public.purchase_requisitions (supplier_name);

CREATE INDEX IF NOT EXISTS idx_purchase_requisitions_cloned_from
  ON public.purchase_requisitions (cloned_from_ticket_id);

CREATE INDEX IF NOT EXISTS idx_depot_transactions_catalog_item_created
  ON public.depot_transactions (catalog_item_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_depot_transactions_origin_requisition_id
  ON public.depot_transactions (origin_requisition_id);

-- 5. One-Way Rejection Immutability Trigger on public.purchase_requisitions
--    Blocks any UPDATE transitioning a REJECTED requisition back to any other
--    live_status. DELETE remains permitted for administrative/test teardown.
CREATE OR REPLACE FUNCTION public.prevent_rejected_requisition_reopen()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.live_status = 'REJECTED' AND NEW.live_status IS DISTINCT FROM 'REJECTED' THEN
    RAISE EXCEPTION 'ONE_WAY_REJECTION_LOCK: Rejected requisition % cannot be reopened or transitioned to %.',
      COALESCE(OLD.ticket_id, OLD.id::TEXT),
      NEW.live_status
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_rejected_requisition_reopen
  ON public.purchase_requisitions;

CREATE TRIGGER trg_prevent_rejected_requisition_reopen
  BEFORE UPDATE ON public.purchase_requisitions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_rejected_requisition_reopen();
