-- =============================================================================
-- Milestone v3.2.0 — Decoupled 4-Dimension RBAC, Granular Sub-Module Permissions
-- & Dynamic Department/Role Catalog (Idempotent, Zero-Lockout Migration)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. EXTEND public.departments WITH primary_module_key & UPSERT 5 CANONICAL DEPTS
-- -----------------------------------------------------------------------------
ALTER TABLE public.departments
  ADD COLUMN IF NOT EXISTS primary_module_key TEXT;

INSERT INTO public.departments (
  code,
  name_en,
  name_tr,
  primary_module_key,
  is_active,
  sort_order
)
VALUES
  (
    'EXECUTIVE',
    'Executive / Management',
    'Üst Yönetim',
    NULL,
    true,
    10
  ),
  (
    'PURCHASING',
    'Purchasing & Orders',
    'Satın Alma ve Siparişler',
    'purchasing',
    true,
    20
  ),
  (
    'DEPOT',
    'Depot & Inventory',
    'Depo ve Envanter',
    'depot',
    true,
    30
  ),
  (
    'AFTERSALES',
    'Aftersales',
    'Satış Sonrası',
    'aftersales',
    true,
    40
  ),
  (
    'TECHNICAL_OFFICE',
    'Technical Office',
    'Teknik Ofis',
    NULL,
    true,
    50
  )
ON CONFLICT (code) DO UPDATE
SET
  name_en = EXCLUDED.name_en,
  name_tr = EXCLUDED.name_tr,
  primary_module_key = EXCLUDED.primary_module_key,
  is_active = true,
  sort_order = EXCLUDED.sort_order,
  updated_at = now();

-- Preserve backward compatibility for legacy alias rows if present
UPDATE public.departments
SET primary_module_key = 'depot', updated_at = now()
WHERE code = 'DEPOT_STORAGE' AND primary_module_key IS NULL;

-- -----------------------------------------------------------------------------
-- 2. CREATE public.department_roles CATALOG & SEED 14 CANONICAL ROLES
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.department_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name_en TEXT NOT NULL,
  name_tr TEXT NOT NULL,
  default_tier SMALLINT NOT NULL CHECK (default_tier BETWEEN 1 AND 4),
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (department_id, code)
);

CREATE INDEX IF NOT EXISTS idx_department_roles_dept_tier
  ON public.department_roles (department_id, default_tier, is_active);

INSERT INTO public.department_roles (
  department_id,
  code,
  name_en,
  name_tr,
  default_tier,
  is_active,
  sort_order
)
SELECT
  d.id,
  v.code,
  v.name_en,
  v.name_tr,
  v.default_tier,
  true,
  v.sort_order
FROM (
  VALUES
    -- Executive / Management
    ('EXECUTIVE', 'EXEC_BOARD_DIRECTOR', 'Executive Board Director', 'Yönetim Kurulu Direktörü', 1, 10),
    -- Purchasing & Orders
    ('PURCHASING', 'PURCH_COORDINATOR', 'Purchasing Coordinator', 'Satın Alma Koordinatörü', 2, 10),
    ('PURCHASING', 'PURCH_SENIOR_STAFF', 'Purchasing Senior Staff', 'Kıdemli Satın Alma Uzmanı', 3, 20),
    ('PURCHASING', 'PURCH_JUNIOR_STAFF', 'Purchasing Junior Staff', 'Satın Alma Asistanı', 4, 30),
    -- Depot & Inventory
    ('DEPOT', 'DEPOT_OVERSEER', 'Depot Overseer', 'Depo Sorumlusu / Müdürü', 2, 10),
    ('DEPOT', 'DEPOT_SENIOR_STAFF', 'Depot Senior Staff', 'Kıdemli Depo Yetkilisi', 3, 20),
    ('DEPOT', 'DEPOT_JUNIOR_STAFF', 'Depot Junior Staff', 'Saha Depo Görevlisi', 4, 30),
    -- Aftersales
    ('AFTERSALES', 'AFTERSALES_GM', 'General Manager', 'Genel Müdür', 2, 10),
    ('AFTERSALES', 'AFTERSALES_COORDINATOR', 'Aftersales Coordinator', 'Satış Sonrası Koordinatörü', 2, 20),
    ('AFTERSALES', 'AFTERSALES_OFFICE_REP', 'Office Representative', 'Ofis Temsilcisi', 3, 30),
    ('AFTERSALES', 'AFTERSALES_SUPPORT_FOLLOWER', 'Support Staff / Follower', 'Destek ve Takip Personeli', 4, 40),
    -- Technical Office
    ('TECHNICAL_OFFICE', 'TECH_GM', 'General Manager', 'Genel Müdür', 2, 10),
    ('TECHNICAL_OFFICE', 'TECH_SENIOR_ENGINEER', 'Senior Engineer', 'Kıdemli Mühendis', 3, 20),
    ('TECHNICAL_OFFICE', 'TECH_SITE_MANAGER', 'Site Manager', 'Şantiye Şefi', 3, 30)
) AS v(dept_code, code, name_en, name_tr, default_tier, sort_order)
JOIN public.departments d ON d.code = v.dept_code
ON CONFLICT (department_id, code) DO UPDATE
SET
  name_en = EXCLUDED.name_en,
  name_tr = EXCLUDED.name_tr,
  default_tier = EXCLUDED.default_tier,
  is_active = true,
  sort_order = EXCLUDED.sort_order,
  updated_at = now();

-- -----------------------------------------------------------------------------
-- 3. ADD DECOUPLED RBAC COLUMNS TO corporate_users & user_invitations
-- -----------------------------------------------------------------------------
ALTER TABLE public.corporate_users
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS department_role_id UUID REFERENCES public.department_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS role_title TEXT,
  ADD COLUMN IF NOT EXISTS module_permissions JSONB;

ALTER TABLE public.user_invitations
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS department_role_id UUID REFERENCES public.department_roles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS role_title TEXT,
  ADD COLUMN IF NOT EXISTS module_permissions JSONB;

CREATE INDEX IF NOT EXISTS idx_corporate_users_department_id
  ON public.corporate_users (department_id);

CREATE INDEX IF NOT EXISTS idx_user_invitations_department_id
  ON public.user_invitations (department_id);

-- Safely relax legacy TEXT CHECK constraints on department / target_department if present
DO $$
DECLARE
  con_rec RECORD;
BEGIN
  FOR con_rec IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.corporate_users'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%department%'
  LOOP
    EXECUTE format('ALTER TABLE public.corporate_users DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
  END LOOP;

  FOR con_rec IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.user_invitations'::regclass
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%target_department%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_invitations DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 4. SAFE, ZERO-LOCKOUT BACKFILL OF EXISTING corporate_users
-- -----------------------------------------------------------------------------
UPDATE public.corporate_users cu
SET
  department_id = CASE
    WHEN UPPER(COALESCE(cu.department::text, '')) IN ('TECH_OFFICE', 'TECHNICAL_OFFICE') THEN (
      SELECT id FROM public.departments WHERE code = 'TECHNICAL_OFFICE' LIMIT 1
    )
    WHEN UPPER(COALESCE(cu.department::text, '')) IN ('DEPOT', 'DEPOT_STORAGE') THEN (
      SELECT id FROM public.departments WHERE code = 'DEPOT' LIMIT 1
    )
    WHEN UPPER(COALESCE(cu.department::text, '')) = 'PURCHASING' THEN (
      SELECT id FROM public.departments WHERE code = 'PURCHASING' LIMIT 1
    )
    WHEN UPPER(COALESCE(cu.department::text, '')) = 'AFTERSALES' THEN (
      SELECT id FROM public.departments WHERE code = 'AFTERSALES' LIMIT 1
    )
    ELSE (
      SELECT id FROM public.departments WHERE code = 'EXECUTIVE' LIMIT 1
    )
  END
WHERE cu.department_id IS NULL;

UPDATE public.corporate_users cu
SET
  department_role_id = COALESCE(
    cu.department_role_id,
    CASE cu.role::text
      WHEN 'EXECUTIVE' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'EXECUTIVE' AND dr.code = 'EXEC_BOARD_DIRECTOR' LIMIT 1)
      WHEN 'PURCHASING_MANAGER' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'PURCHASING' AND dr.code = 'PURCH_COORDINATOR' LIMIT 1)
      WHEN 'PURCHASING_AGENT' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'PURCHASING' AND dr.code = 'PURCH_SENIOR_STAFF' LIMIT 1)
      WHEN 'PURCHASING_JUNIOR' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'PURCHASING' AND dr.code = 'PURCH_JUNIOR_STAFF' LIMIT 1)
      WHEN 'DEPOT_MANAGER' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'DEPOT' AND dr.code = 'DEPOT_OVERSEER' LIMIT 1)
      WHEN 'DEPOT_SENIOR_STAFF' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'DEPOT' AND dr.code = 'DEPOT_SENIOR_STAFF' LIMIT 1)
      WHEN 'DEPOT_JUNIOR_STAFF' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'DEPOT' AND dr.code = 'DEPOT_JUNIOR_STAFF' LIMIT 1)
      WHEN 'TECH_OFFICE_MANAGER' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'TECHNICAL_OFFICE' AND dr.code = 'TECH_GM' LIMIT 1)
      WHEN 'TECH_OFFICE_USER' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'TECHNICAL_OFFICE' AND dr.code = 'TECH_SENIOR_ENGINEER' LIMIT 1)
      WHEN 'TECH_OFFICE_JUNIOR' THEN (SELECT dr.id FROM public.department_roles dr JOIN public.departments d ON d.id = dr.department_id WHERE d.code = 'TECHNICAL_OFFICE' AND dr.code = 'TECH_SITE_MANAGER' LIMIT 1)
      ELSE NULL
    END
  ),
  role_title = COALESCE(NULLIF(TRIM(cu.role_title), ''), cu.job_title),
  module_permissions = COALESCE(
    cu.module_permissions,
    CASE
      WHEN COALESCE(cu.authority_tier, 4) <= 1 OR cu.role::text IN ('SYSTEM_ADMIN', 'EXECUTIVE') THEN
        '{"purchasing":{"access":"EDIT","subModules":{"intake_calculator":"EDIT","requisition_workspace":"EDIT","accounting":"EDIT"}},"depot":{"access":"EDIT","subModules":{"inventory_stock":"EDIT","monitoring_reports":"EDIT"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"EDIT","project_maps":"EDIT"}},"aftersales":{"access":"EDIT","subModules":{"customer_portal":"EDIT","catalog_management":"EDIT","customer_relations":"EDIT"}}}'::jsonb
      WHEN cu.role::text = 'PURCHASING_MANAGER' THEN
        '{"purchasing":{"access":"EDIT","subModules":{"intake_calculator":"EDIT","requisition_workspace":"EDIT","accounting":"EDIT"}},"depot":{"access":"READ_ONLY","subModules":{"inventory_stock":"READ_ONLY","monitoring_reports":"READ_ONLY"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"READ_ONLY","project_maps":"READ_ONLY"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN cu.role::text = 'DEPOT_MANAGER' THEN
        '{"purchasing":{"access":"READ_ONLY","subModules":{"intake_calculator":"READ_ONLY","requisition_workspace":"READ_ONLY","accounting":"NONE"}},"depot":{"access":"EDIT","subModules":{"inventory_stock":"EDIT","monitoring_reports":"EDIT"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"READ_ONLY","project_maps":"READ_ONLY"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN cu.role::text = 'TECH_OFFICE_MANAGER' THEN
        '{"purchasing":{"access":"EDIT","subModules":{"intake_calculator":"EDIT","requisition_workspace":"EDIT","accounting":"READ_ONLY"}},"depot":{"access":"READ_ONLY","subModules":{"inventory_stock":"READ_ONLY","monitoring_reports":"READ_ONLY"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"EDIT","project_maps":"EDIT"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN cu.role::text = 'PURCHASING_AGENT' THEN
        '{"purchasing":{"access":"EDIT","subModules":{"intake_calculator":"EDIT","requisition_workspace":"EDIT","accounting":"NONE"}},"depot":{"access":"READ_ONLY","subModules":{"inventory_stock":"READ_ONLY","monitoring_reports":"READ_ONLY"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"READ_ONLY","project_maps":"READ_ONLY"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN cu.role::text = 'DEPOT_SENIOR_STAFF' THEN
        '{"purchasing":{"access":"READ_ONLY","subModules":{"intake_calculator":"READ_ONLY","requisition_workspace":"NONE","accounting":"NONE"}},"depot":{"access":"EDIT","subModules":{"inventory_stock":"EDIT","monitoring_reports":"READ_ONLY"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"READ_ONLY","project_maps":"READ_ONLY"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN cu.role::text = 'TECH_OFFICE_USER' THEN
        '{"purchasing":{"access":"EDIT","subModules":{"intake_calculator":"EDIT","requisition_workspace":"EDIT","accounting":"NONE"}},"depot":{"access":"READ_ONLY","subModules":{"inventory_stock":"READ_ONLY","monitoring_reports":"READ_ONLY"}},"portfolio":{"access":"EDIT","subModules":{"portfolio_explorer":"EDIT","construction_map":"READ_ONLY","project_maps":"READ_ONLY"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN UPPER(COALESCE(cu.department::text, '')) IN ('DEPOT', 'DEPOT_STORAGE') THEN
        '{"purchasing":{"access":"NONE"},"depot":{"access":"READ_ONLY","subModules":{"inventory_stock":"READ_ONLY","monitoring_reports":"NONE"}},"portfolio":{"access":"READ_ONLY","subModules":{"portfolio_explorer":"READ_ONLY","construction_map":"NONE","project_maps":"NONE"}},"aftersales":{"access":"NONE"}}'::jsonb
      WHEN UPPER(COALESCE(cu.department::text, '')) = 'PURCHASING' THEN
        '{"purchasing":{"access":"READ_ONLY","subModules":{"intake_calculator":"READ_ONLY","requisition_workspace":"NONE","accounting":"NONE"}},"depot":{"access":"NONE"},"portfolio":{"access":"READ_ONLY","subModules":{"portfolio_explorer":"READ_ONLY","construction_map":"NONE","project_maps":"NONE"}},"aftersales":{"access":"NONE"}}'::jsonb
      ELSE
        '{"purchasing":{"access":"READ_ONLY","subModules":{"intake_calculator":"READ_ONLY","requisition_workspace":"NONE","accounting":"NONE"}},"depot":{"access":"READ_ONLY","subModules":{"inventory_stock":"READ_ONLY","monitoring_reports":"NONE"}},"portfolio":{"access":"READ_ONLY","subModules":{"portfolio_explorer":"READ_ONLY","construction_map":"NONE","project_maps":"NONE"}},"aftersales":{"access":"NONE"}}'::jsonb
    END
  )
WHERE cu.module_permissions IS NULL OR cu.department_role_id IS NULL;

-- -----------------------------------------------------------------------------
-- 5. FORCE ROW-LEVEL SECURITY (ZERO ANON ACCESS) ON DEPARTMENTS & ROLES
-- -----------------------------------------------------------------------------
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.departments FROM anon;

DROP POLICY IF EXISTS departments_select_policy ON public.departments;
CREATE POLICY departments_select_policy ON public.departments
  FOR SELECT TO authenticated
  USING (public.is_active_corporate_user());

DROP POLICY IF EXISTS departments_write_policy ON public.departments;
CREATE POLICY departments_write_policy ON public.departments
  FOR ALL TO authenticated
  USING (public.is_active_corporate_user() AND public.current_user_tier() = 0)
  WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() = 0);

ALTER TABLE public.department_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.department_roles FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.department_roles FROM anon;

DROP POLICY IF EXISTS department_roles_select_policy ON public.department_roles;
CREATE POLICY department_roles_select_policy ON public.department_roles
  FOR SELECT TO authenticated
  USING (public.is_active_corporate_user());

DROP POLICY IF EXISTS department_roles_write_policy ON public.department_roles;
CREATE POLICY department_roles_write_policy ON public.department_roles
  FOR ALL TO authenticated
  USING (public.is_active_corporate_user() AND public.current_user_tier() = 0)
  WITH CHECK (public.is_active_corporate_user() AND public.current_user_tier() = 0);

-- -----------------------------------------------------------------------------
-- 6. EXTEND auth_audit_logs.event_type CHECK CONSTRAINT ADDITIVELY
-- -----------------------------------------------------------------------------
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
    EXECUTE format('ALTER TABLE public.auth_audit_logs DROP CONSTRAINT IF EXISTS %I', con_rec.conname);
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
      'PASSWORD_CHANGED',
      'EXTERNAL_PORTAL_UPDATED',
      'DEPARTMENT_CREATED',
      'DEPARTMENT_UPDATED',
      'DEPARTMENT_ROLE_UPDATED',
      'USER_PERMISSIONS_UPDATED',
      'USER_ROLE_CHANGED'
    ));
