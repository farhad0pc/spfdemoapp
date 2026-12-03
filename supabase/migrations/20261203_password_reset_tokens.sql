-- =============================================================================
-- Milestone v3.0.4 — Unified 3-Path Password Recovery & Reset Token Store
-- =============================================================================

BEGIN;

-- 1. Bot-proof SHA-256 hashed password reset tokens table
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  corporate_user_id UUID NOT NULL REFERENCES public.corporate_users(id) ON DELETE CASCADE,
  auth_user_id UUID NOT NULL,
  email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  source TEXT NOT NULL CHECK (source IN ('ADMIN_LINK', 'SELF_EMAIL')),
  issued_by_user_id UUID REFERENCES public.corporate_users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_email_created
  ON public.password_reset_tokens (email, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_corp_user
  ON public.password_reset_tokens (corporate_user_id, created_at DESC);

-- Strictly restrict access to service_role (RLS enabled with no public policies)
ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;

-- 2. Extend public.auth_audit_logs.event_type check constraint for v3.0.4 password events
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
      'APPROVAL_REJECTED',
      'ADMIN_RECOVERY_LINK_ISSUED',
      'PASSWORD_RESET_REQUESTED',
      'PASSWORD_RESET_COMPLETED',
      'PASSWORD_CHANGED'
    ));

COMMIT;
