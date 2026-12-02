-- =============================================================================
-- Milestone v3.0.0 — Security Audit Remediation: Idempotent RLS Cleanup
-- Target Project: spfdemoapp (Caesar Operations & Purchasing Platform)
-- =============================================================================
-- Drops ALL existing policies (including legacy permissive TO anon / TO public
-- and recursive policies) on:
--   1. public.depot_stock_balances
--   2. public.inventory_catalog
--   3. public.corporate_users
--   4. public.user_invitations
-- Re-enables & forces RLS and recreates clean, non-recursive TO authenticated
-- policies with zero anon table access.
-- =============================================================================

DO $$
DECLARE
  pol RECORD;
  tbl TEXT;
BEGIN
  FOR pol IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'depot_stock_balances',
        'inventory_catalog',
        'corporate_users',
        'user_invitations'
      )
  LOOP
    EXECUTE format(
      'DROP POLICY IF EXISTS %I ON %I.%I',
      pol.policyname,
      pol.schemaname,
      pol.tablename
    );
  END LOOP;

  FOREACH tbl IN ARRAY ARRAY[
    'depot_stock_balances',
    'inventory_catalog',
    'corporate_users',
    'user_invitations'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
      EXECUTE format('REVOKE ALL ON public.%I FROM anon', tbl);
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 1. public.depot_stock_balances (Authenticated Active Users Only)
-- -----------------------------------------------------------------------------
CREATE POLICY depot_stock_balances_auth_select
  ON public.depot_stock_balances
  FOR SELECT TO authenticated
  USING (public.is_active_corporate_user());

CREATE POLICY depot_stock_balances_auth_insert
  ON public.depot_stock_balances
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 3
  );

CREATE POLICY depot_stock_balances_auth_update
  ON public.depot_stock_balances
  FOR UPDATE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 3
  )
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 3
  );

CREATE POLICY depot_stock_balances_auth_delete
  ON public.depot_stock_balances
  FOR DELETE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  );

-- -----------------------------------------------------------------------------
-- 2. public.inventory_catalog (Authenticated Active Users Only)
-- -----------------------------------------------------------------------------
CREATE POLICY inventory_catalog_auth_select
  ON public.inventory_catalog
  FOR SELECT TO authenticated
  USING (public.is_active_corporate_user());

CREATE POLICY inventory_catalog_auth_insert
  ON public.inventory_catalog
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 3
  );

CREATE POLICY inventory_catalog_auth_update
  ON public.inventory_catalog
  FOR UPDATE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  )
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  );

CREATE POLICY inventory_catalog_auth_delete
  ON public.inventory_catalog
  FOR DELETE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  );

-- -----------------------------------------------------------------------------
-- 3. public.corporate_users (Non-Recursive Self-Row + Tier 0-2 Management)
-- -----------------------------------------------------------------------------
CREATE POLICY corporate_users_select_policy
  ON public.corporate_users
  FOR SELECT TO authenticated
  USING (
    auth_user_id = auth.uid()
    OR (
      public.is_active_corporate_user()
      AND public.current_user_tier() <= 2
    )
  );

CREATE POLICY corporate_users_insert_policy
  ON public.corporate_users
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
    AND authority_tier > public.current_user_tier()
  );

CREATE POLICY corporate_users_update_policy
  ON public.corporate_users
  FOR UPDATE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (
      auth_user_id = auth.uid()
      OR (
        public.current_user_tier() <= 2
        AND authority_tier > public.current_user_tier()
        AND NOT COALESCE(is_protected_root, false)
      )
    )
  )
  WITH CHECK (
    public.is_active_corporate_user()
    AND (
      (auth_user_id = auth.uid() AND authority_tier >= public.current_user_tier())
      OR (
        public.current_user_tier() <= 2
        AND authority_tier > public.current_user_tier()
        AND NOT COALESCE(is_protected_root, false)
      )
    )
  );

CREATE POLICY corporate_users_delete_policy
  ON public.corporate_users
  FOR DELETE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
    AND authority_tier > public.current_user_tier()
    AND NOT COALESCE(is_protected_root, false)
  );

-- -----------------------------------------------------------------------------
-- 4. public.user_invitations (Tier 0-2 Governance Only; Zero Anon Access)
-- -----------------------------------------------------------------------------
CREATE POLICY user_invitations_auth_select
  ON public.user_invitations
  FOR SELECT TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  );

CREATE POLICY user_invitations_auth_write
  ON public.user_invitations
  FOR ALL TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  )
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  );
