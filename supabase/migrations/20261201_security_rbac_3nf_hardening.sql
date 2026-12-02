-- =============================================================================
-- Milestone v3.0.0 — Stage 1: 3NF Org Hierarchy, Identity Binding, Audit & RLS
-- Target Project: spfdemoapp (Caesar Operations & Purchasing Platform)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. EVOLVE public.corporate_users FOR AUTH BINDING, SUPERVISOR & MFA POLICY
-- -----------------------------------------------------------------------------
ALTER TABLE public.corporate_users
  ADD COLUMN IF NOT EXISTS auth_user_id UUID,
  ADD COLUMN IF NOT EXISTS supervisor_id UUID,
  ADD COLUMN IF NOT EXISTS mfa_enforced BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'corporate_users_auth_user_id_fkey'
      AND conrelid = 'public.corporate_users'::regclass
  ) THEN
    ALTER TABLE public.corporate_users
      ADD CONSTRAINT corporate_users_auth_user_id_fkey
      FOREIGN KEY (auth_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'corporate_users_auth_user_id_unique'
      AND conrelid = 'public.corporate_users'::regclass
  ) THEN
    ALTER TABLE public.corporate_users
      ADD CONSTRAINT corporate_users_auth_user_id_unique UNIQUE (auth_user_id);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'corporate_users_supervisor_id_fkey'
      AND conrelid = 'public.corporate_users'::regclass
  ) THEN
    ALTER TABLE public.corporate_users
      ADD CONSTRAINT corporate_users_supervisor_id_fkey
      FOREIGN KEY (supervisor_id) REFERENCES public.corporate_users(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_corporate_users_auth_user_id
  ON public.corporate_users (auth_user_id);

CREATE INDEX IF NOT EXISTS idx_corporate_users_supervisor_id
  ON public.corporate_users (supervisor_id);

-- -----------------------------------------------------------------------------
-- 2. 3NF ORGANIZATIONAL HIERARCHY (DEPARTMENTS, TEAMS, MEMBERSHIPS, MODULES)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_tr TEXT NOT NULL,
  head_user_id UUID REFERENCES public.corporate_users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Align existing public.teams columns safely if already present
ALTER TABLE public.teams
  ADD COLUMN IF NOT EXISTS team_id UUID DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS code TEXT,
  ADD COLUMN IF NOT EXISTS name_en TEXT,
  ADD COLUMN IF NOT EXISTS name_tr TEXT,
  ADD COLUMN IF NOT EXISTS department TEXT,
  ADD COLUMN IF NOT EXISTS lead_user_id UUID,
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
DECLARE
  teams_key_col TEXT;
BEGIN
  SELECT kcu.column_name
  INTO teams_key_col
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON tc.constraint_name = kcu.constraint_name
   AND tc.table_schema = kcu.table_schema
  WHERE tc.table_schema = 'public'
    AND tc.table_name = 'teams'
    AND tc.constraint_type IN ('PRIMARY KEY', 'UNIQUE')
  ORDER BY CASE tc.constraint_type WHEN 'PRIMARY KEY' THEN 1 ELSE 2 END, kcu.ordinal_position
  LIMIT 1;

  IF teams_key_col IS NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'teams' AND column_name = 'team_id'
  ) THEN
    ALTER TABLE public.teams ADD CONSTRAINT teams_team_id_unique UNIQUE (team_id);
    teams_key_col := 'team_id';
  END IF;

  IF teams_key_col IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS public.user_team_memberships (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID NOT NULL REFERENCES public.corporate_users(id) ON DELETE CASCADE,
      department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
      team_id UUID,
      is_primary BOOLEAN NOT NULL DEFAULT false,
      assigned_by UUID REFERENCES public.corporate_users(id) ON DELETE SET NULL,
      assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE (user_id, department_id, team_id)
    );

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'user_team_memberships_team_id_fkey'
        AND conrelid = 'public.user_team_memberships'::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.user_team_memberships ADD CONSTRAINT user_team_memberships_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(%I) ON DELETE SET NULL',
        teams_key_col
      );
    END IF;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_user_team_memberships_user
  ON public.user_team_memberships (user_id);

CREATE INDEX IF NOT EXISTS idx_user_team_memberships_dept
  ON public.user_team_memberships (department_id, team_id);

CREATE TABLE IF NOT EXISTS public.department_module_access (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  module_key TEXT NOT NULL,
  min_tier SMALLINT NOT NULL DEFAULT 4 CHECK (min_tier BETWEEN 0 AND 4),
  can_create BOOLEAN NOT NULL DEFAULT true,
  can_edit BOOLEAN NOT NULL DEFAULT true,
  can_approve BOOLEAN NOT NULL DEFAULT false,
  can_delete BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (department_id, module_key)
);

-- Seed initial active departments (Aftersales & Depot & Storage) + existing core codes
INSERT INTO public.departments (code, name_en, name_tr, is_active, sort_order)
VALUES
  ('AFTERSALES', 'Aftersales', 'Satış Sonrası Hizmetler', true, 10),
  ('DEPOT_STORAGE', 'Depot & Storage', 'Depo ve Stok Yönetimi', true, 20),
  ('DEPOT', 'Depot & Logistics', 'Depo ve Lojistik', true, 25),
  ('PURCHASING', 'Purchasing & Procurement', 'Satın Alma', true, 30),
  ('TECH_OFFICE', 'Technical Office', 'Teknik Ofis', true, 40),
  ('EXECUTIVE', 'Executive Leadership', 'Üst Yönetim', true, 50),
  ('SYSTEM', 'System Administration', 'Sistem Yönetimi', true, 60)
ON CONFLICT (code) DO NOTHING;

-- Seed default teams safely even if teams_department_check restricts department values
DO $$
DECLARE
  v_row RECORD;
BEGIN
  FOR v_row IN
    SELECT *
    FROM (
      VALUES
        ('AFTERSALES_FIELD', 'Aftersales Field Operations', 'Saha Satış Sonrası Ekibi', 'AFTERSALES'),
        ('AFTERSALES_SUPPORT', 'Customer Care & Handover', 'Teslimat ve Müşteri Destek', 'AFTERSALES'),
        ('DEPOT_RECEIVING', 'Inbound & Barcode Receiving', 'Mal Kabul ve Barkod Ekibi', 'DEPOT_STORAGE'),
        ('DEPOT_DISPATCH', 'Inventory Dispatch & Stock', 'Stok Sevk ve Envanter Ekibi', 'DEPOT_STORAGE')
    ) AS v(code, name_en, name_tr, department)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.teams t
      WHERE COALESCE(t.code, '') = v_row.code
        AND COALESCE(t.department, '') = v_row.department
    ) THEN
      BEGIN
        INSERT INTO public.teams (code, name_en, name_tr, department, is_active)
        VALUES (v_row.code, v_row.name_en, v_row.name_tr, v_row.department, true);
      EXCEPTION WHEN check_violation THEN
        RAISE NOTICE 'Skipped team seed (%) for department (%) due to check constraint', v_row.code, v_row.department;
      END;
    END IF;
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 3. WEBAUTHN PASSKEYS (DOMAIN-SCOPED rp_id) & IMMUTABLE AUTH/APPROVAL AUDIT LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_passkeys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.corporate_users(id) ON DELETE CASCADE,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  sign_count BIGINT NOT NULL DEFAULT 0 CHECK (sign_count >= 0),
  rp_id TEXT NOT NULL,
  device_name TEXT,
  transports TEXT[],
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_passkeys_user_rpid
  ON public.user_passkeys (user_id, rp_id);

CREATE TABLE IF NOT EXISTS public.auth_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES public.corporate_users(id) ON DELETE SET NULL,
  actor_email TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'LOGIN_SUCCESS',
      'LOGIN_FAILED',
      'LOGOUT',
      'INVITE_SENT',
      'INVITE_ACCEPTED',
      'USER_SUSPENDED',
      'MFA_ENROLLED',
      'MFA_RESET',
      'APPROVAL_GRANTED',
      'APPROVAL_REJECTED'
    )
  ),
  auth_method TEXT CHECK (auth_method IN ('PASSWORD', 'PASSKEY', 'TOTP', 'INVITE', 'APPROVAL_TOKEN', 'SYSTEM')),
  target_ref TEXT,
  ip_address TEXT,
  user_agent TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_actor_time
  ON public.auth_audit_logs (actor_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_auth_audit_logs_event_time
  ON public.auth_audit_logs (event_type, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. SECURITY DEFINER RBAC HELPER FUNCTIONS (LOCKED search_path = public)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_active_corporate_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.corporate_users cu
    WHERE cu.auth_user_id = auth.uid()
      AND COALESCE(cu.account_status::text, 'ACTIVE') = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.current_user_tier()
RETURNS SMALLINT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT LEAST(GREATEST(cu.authority_tier::int, 0), 4)::smallint
      FROM public.corporate_users cu
      WHERE cu.auth_user_id = auth.uid()
        AND COALESCE(cu.account_status::text, 'ACTIVE') = 'ACTIVE'
      LIMIT 1
    ),
    99::smallint
  );
$$;

CREATE OR REPLACE FUNCTION public.current_corporate_user_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT cu.id
  FROM public.corporate_users cu
  WHERE cu.auth_user_id = auth.uid()
    AND COALESCE(cu.account_status::text, 'ACTIVE') = 'ACTIVE'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.manages_department(target_dept_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN public.current_user_tier() IN (0, 1) THEN true
    WHEN public.current_user_tier() = 2 THEN EXISTS (
      SELECT 1
      FROM public.corporate_users cu
      LEFT JOIN public.departments d ON UPPER(d.code) = UPPER(cu.department::text)
      LEFT JOIN public.user_team_memberships utm ON utm.user_id = cu.id
      WHERE cu.auth_user_id = auth.uid()
        AND COALESCE(cu.account_status::text, 'ACTIVE') = 'ACTIVE'
        AND (d.id = target_dept_id OR utm.department_id = target_dept_id)
    )
    ELSE false
  END;
$$;

-- -----------------------------------------------------------------------------
-- 5. ENABLE ROW-LEVEL SECURITY & DEFINE POLICIES
-- -----------------------------------------------------------------------------
ALTER TABLE public.corporate_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.teams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_team_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_module_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS corporate_users_select_policy ON public.corporate_users;
CREATE POLICY corporate_users_select_policy ON public.corporate_users
  FOR SELECT TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (
      auth_user_id = auth.uid()
      OR public.current_user_tier() <= 2
    )
  );

DROP POLICY IF EXISTS corporate_users_insert_policy ON public.corporate_users;
CREATE POLICY corporate_users_insert_policy ON public.corporate_users
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
    AND authority_tier > public.current_user_tier()
  );

DROP POLICY IF EXISTS corporate_users_update_policy ON public.corporate_users;
CREATE POLICY corporate_users_update_policy ON public.corporate_users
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

DROP POLICY IF EXISTS corporate_users_delete_policy ON public.corporate_users;
CREATE POLICY corporate_users_delete_policy ON public.corporate_users
  FOR DELETE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
    AND authority_tier > public.current_user_tier()
    AND NOT COALESCE(is_protected_root, false)
  );

DROP POLICY IF EXISTS departments_select_policy ON public.departments;
CREATE POLICY departments_select_policy ON public.departments
  FOR SELECT TO authenticated USING (public.is_active_corporate_user());

DROP POLICY IF EXISTS departments_write_policy ON public.departments;
CREATE POLICY departments_write_policy ON public.departments
  FOR ALL TO authenticated
  USING (public.is_active_corporate_user() AND public.current_user_tier() <= 1)
  WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() <= 1);

DROP POLICY IF EXISTS teams_select_policy ON public.teams;
CREATE POLICY teams_select_policy ON public.teams
  FOR SELECT TO authenticated USING (public.is_active_corporate_user());

DROP POLICY IF EXISTS teams_write_policy ON public.teams;
CREATE POLICY teams_write_policy ON public.teams
  FOR ALL TO authenticated
  USING (public.is_active_corporate_user() AND public.current_user_tier() <= 2)
  WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() <= 2);

DROP POLICY IF EXISTS memberships_select_policy ON public.user_team_memberships;
CREATE POLICY memberships_select_policy ON public.user_team_memberships
  FOR SELECT TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (user_id = public.current_corporate_user_id() OR public.current_user_tier() <= 2)
  );

DROP POLICY IF EXISTS memberships_write_policy ON public.user_team_memberships;
CREATE POLICY memberships_write_policy ON public.user_team_memberships
  FOR ALL TO authenticated
  USING (public.is_active_corporate_user() AND public.manages_department(department_id))
  WITH CHECK (public.is_active_corporate_user() AND public.manages_department(department_id));

DROP POLICY IF EXISTS dept_module_access_select_policy ON public.department_module_access;
CREATE POLICY dept_module_access_select_policy ON public.department_module_access
  FOR SELECT TO authenticated USING (public.is_active_corporate_user());

DROP POLICY IF EXISTS dept_module_access_write_policy ON public.department_module_access;
CREATE POLICY dept_module_access_write_policy ON public.department_module_access
  FOR ALL TO authenticated
  USING (public.is_active_corporate_user() AND public.current_user_tier() <= 1)
  WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() <= 1);

DROP POLICY IF EXISTS user_passkeys_select_policy ON public.user_passkeys;
CREATE POLICY user_passkeys_select_policy ON public.user_passkeys
  FOR SELECT TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (user_id = public.current_corporate_user_id() OR public.current_user_tier() = 0)
  );

DROP POLICY IF EXISTS user_passkeys_insert_policy ON public.user_passkeys;
CREATE POLICY user_passkeys_insert_policy ON public.user_passkeys
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_corporate_user()
    AND user_id = public.current_corporate_user_id()
  );

DROP POLICY IF EXISTS user_passkeys_update_policy ON public.user_passkeys;
CREATE POLICY user_passkeys_update_policy ON public.user_passkeys
  FOR UPDATE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (user_id = public.current_corporate_user_id() OR public.current_user_tier() = 0)
  );

DROP POLICY IF EXISTS user_passkeys_delete_policy ON public.user_passkeys;
CREATE POLICY user_passkeys_delete_policy ON public.user_passkeys
  FOR DELETE TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (user_id = public.current_corporate_user_id() OR public.current_user_tier() = 0)
  );

DROP POLICY IF EXISTS auth_audit_logs_select_policy ON public.auth_audit_logs;
CREATE POLICY auth_audit_logs_select_policy ON public.auth_audit_logs
  FOR SELECT TO authenticated
  USING (
    public.is_active_corporate_user()
    AND (actor_user_id = public.current_corporate_user_id() OR public.current_user_tier() <= 1)
  );

DROP POLICY IF EXISTS auth_audit_logs_insert_policy ON public.auth_audit_logs;
CREATE POLICY auth_audit_logs_insert_policy ON public.auth_audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_corporate_user());

-- -----------------------------------------------------------------------------
-- 6. PRESERVE PUBLIC READS ON inventory-media & GATE WRITES/DELETES BY TIER
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'inventory-media',
  'inventory-media',
  true,
  5242880,
  ARRAY['image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE
SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

DROP POLICY IF EXISTS "Allow public read on inventory-media bucket" ON storage.objects;
CREATE POLICY "Allow public read on inventory-media bucket"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'inventory-media');

DROP POLICY IF EXISTS "Allow authenticated insert on inventory-media bucket" ON storage.objects;
CREATE POLICY "Allow authenticated insert on inventory-media bucket"
  ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'inventory-media'
    AND public.is_active_corporate_user()
    AND public.current_user_tier() <= 4
  );

DROP POLICY IF EXISTS "Allow authenticated update on inventory-media bucket" ON storage.objects;
CREATE POLICY "Allow authenticated update on inventory-media bucket"
  ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'inventory-media'
    AND public.is_active_corporate_user()
    AND public.current_user_tier() <= 3
  );

DROP POLICY IF EXISTS "Allow tier 0-2 delete on inventory-media bucket" ON storage.objects;
CREATE POLICY "Allow tier 0-2 delete on inventory-media bucket"
  ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'inventory-media'
    AND public.is_active_corporate_user()
    AND public.current_user_tier() <= 2
  );

-- -----------------------------------------------------------------------------
-- 7. DEFENSIVE RLS ENABLEMENT ON EXISTING OPERATIONAL TABLES IF PRESENT
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'inventory_catalog',
    'purchase_requisitions',
    'requisitions',
    'requisition_items',
    'requisition_approvals',
    'depot_locations',
    'depot_stock_balances',
    'depot_transactions',
    'depot_movements',
    'asset_register',
    'portfolio_projects',
    'portfolio_buildings'
  ]
  LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);

      EXECUTE format('DROP POLICY IF EXISTS %I_auth_select ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I_auth_select ON public.%I FOR SELECT TO authenticated USING (public.is_active_corporate_user())',
        tbl, tbl
      );

      EXECUTE format('DROP POLICY IF EXISTS %I_auth_insert ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I_auth_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() <= 4)',
        tbl, tbl
      );

      EXECUTE format('DROP POLICY IF EXISTS %I_auth_update ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I_auth_update ON public.%I FOR UPDATE TO authenticated USING (public.is_active_corporate_user() AND public.current_user_tier() <= 3) WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() <= 3)',
        tbl, tbl
      );

      EXECUTE format('DROP POLICY IF EXISTS %I_auth_delete ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY %I_auth_delete ON public.%I FOR DELETE TO authenticated USING (public.is_active_corporate_user() AND public.current_user_tier() <= 2)',
        tbl, tbl
      );
    END IF;
  END LOOP;
END $$;
