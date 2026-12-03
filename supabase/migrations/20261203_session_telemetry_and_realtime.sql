-- =============================================================================
-- Milestone v3.0.2 — Session Duration, Device/Browser Telemetry & Realtime CDC
-- =============================================================================

BEGIN;

-- 1. Extend public.auth_audit_logs with session lifecycle & device/browser columns
ALTER TABLE public.auth_audit_logs
  ADD COLUMN IF NOT EXISTS session_id UUID,
  ADD COLUMN IF NOT EXISTS login_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS logout_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS session_duration_seconds INTEGER CHECK (session_duration_seconds IS NULL OR session_duration_seconds >= 0),
  ADD COLUMN IF NOT EXISTS device_type TEXT,
  ADD COLUMN IF NOT EXISTS browser TEXT,
  ADD COLUMN IF NOT EXISTS os TEXT;

-- 2. Allow 'SESSION_EXPIRED' in auth_audit_logs.event_type
ALTER TABLE public.auth_audit_logs
  DROP CONSTRAINT IF EXISTS auth_audit_logs_event_type_check;

DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.auth_audit_logs'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%event_type%'
  LOOP
    EXECUTE CONCAT('ALTER TABLE public.auth_audit_logs DROP CONSTRAINT IF EXISTS ', quote_ident(con_rec.conname));
  END LOOP;
END $$;

ALTER TABLE public.auth_audit_logs
  ADD CONSTRAINT auth_audit_logs_event_type_check
    CHECK (event_type IN (
      'LOGIN_SUCCESS',
      'LOGIN_FAILED',
      'LOGOUT',
      'SESSION_EXPIRED',
      'INVITE_SENT',
      'INVITE_ACCEPTED',
      'USER_SUSPENDED',
      'MFA_ENROLLED',
      'MFA_RESET',
      'APPROVAL_GRANTED',
      'APPROVAL_REJECTED'
    ));

CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_session_id
  ON public.auth_audit_logs (session_id, created_at DESC);

-- 3. Enable Supabase Realtime CDC publication for Depot & Catalog tables (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.depot_stock_balances;
    EXCEPTION WHEN duplicate_object OR undefined_table THEN NULL;
    END;

    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.depot_transactions;
    EXCEPTION WHEN duplicate_object OR undefined_table THEN NULL;
    END;

    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.inventory_catalog;
    EXCEPTION WHEN duplicate_object OR undefined_table THEN NULL;
    END;
  END IF;
END $$;

COMMIT;
