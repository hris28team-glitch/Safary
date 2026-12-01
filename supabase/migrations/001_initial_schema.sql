-- ============================================================================
-- Safari Business Solutions (شركة سفاري لحلول الاعمال)
-- Complete PostgreSQL / Supabase Database Schema, Triggers, Views & RLS
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Employees Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL CHECK (char_length(trim(full_name)) BETWEEN 2 AND 120),
  email TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  department TEXT NOT NULL DEFAULT 'عام' CHECK (char_length(trim(department)) BETWEEN 1 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_email_lower_unique
  ON public.employees (lower(trim(email)));

CREATE INDEX IF NOT EXISTS idx_employees_is_active
  ON public.employees (is_active);

-- ----------------------------------------------------------------------------
-- 2. Attendance Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Cairo')::date),
  check_in TIMESTAMPTZ NOT NULL DEFAULT now(),
  check_out TIMESTAMPTZ,
  check_in_latitude DOUBLE PRECISION CHECK (check_in_latitude IS NULL OR (check_in_latitude BETWEEN -90 AND 90)),
  check_in_longitude DOUBLE PRECISION CHECK (check_in_longitude IS NULL OR (check_in_longitude BETWEEN -180 AND 180)),
  check_in_accuracy DOUBLE PRECISION CHECK (check_in_accuracy IS NULL OR (check_in_accuracy BETWEEN 0 AND 50000)),
  check_out_latitude DOUBLE PRECISION CHECK (check_out_latitude IS NULL OR (check_out_latitude BETWEEN -90 AND 90)),
  check_out_longitude DOUBLE PRECISION CHECK (check_out_longitude IS NULL OR (check_out_longitude BETWEEN -180 AND 180)),
  check_out_accuracy DOUBLE PRECISION CHECK (check_out_accuracy IS NULL OR (check_out_accuracy BETWEEN 0 AND 50000)),
  working_minutes INTEGER CHECK (working_minutes IS NULL OR (working_minutes BETWEEN 0 AND 1440)),
  status TEXT NOT NULL CHECK (status IN ('present', 'late', 'completed')),
  corrected_by_admin BOOLEAN NOT NULL DEFAULT false,
  correction_note TEXT CHECK (correction_note IS NULL OR char_length(correction_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_attendance_employee_date UNIQUE (employee_id, attendance_date),
  CONSTRAINT chk_checkout_after_checkin CHECK (check_out IS NULL OR check_out >= check_in)
);

CREATE INDEX IF NOT EXISTS idx_attendance_date
  ON public.attendance (attendance_date DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_employee_date
  ON public.attendance (employee_id, attendance_date DESC);

CREATE INDEX IF NOT EXISTS idx_attendance_status
  ON public.attendance (status);

CREATE INDEX IF NOT EXISTS idx_attendance_missing_checkout
  ON public.attendance (attendance_date DESC)
  WHERE check_out IS NULL;

-- ----------------------------------------------------------------------------
-- 3. Admins Table (Linked to Supabase Auth Users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('super_admin', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_admins_email_lower_unique
  ON public.admins (lower(trim(email)));

-- ----------------------------------------------------------------------------
-- 4. Attendance Settings Table (Singleton 'default')
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  company_name TEXT NOT NULL DEFAULT 'شركة سفاري لحلول الاعمال',
  work_start_time TEXT NOT NULL DEFAULT '09:00' CHECK (work_start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  work_end_time TEXT NOT NULL DEFAULT '17:00' CHECK (work_end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  grace_period_minutes INTEGER NOT NULL DEFAULT 15 CHECK (grace_period_minutes BETWEEN 0 AND 180),
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  require_location BOOLEAN NOT NULL DEFAULT true,
  max_accuracy_meters INTEGER NOT NULL DEFAULT 500 CHECK (max_accuracy_meters BETWEEN 10 AND 50000),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 5. Immutable Audit Logs Table (Admin Correction Trail)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID NOT NULL REFERENCES public.attendance(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
  employee_name TEXT NOT NULL,
  attendance_date DATE NOT NULL,
  admin_email TEXT NOT NULL,
  admin_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 3 AND 500),
  previous_values JSONB NOT NULL,
  new_values JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_attendance_id
  ON public.audit_logs (attendance_id);

-- ----------------------------------------------------------------------------
-- Triggers: Timestamps & Automatic Working Duration Calculation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_attendance_metrics()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.check_out IS NOT NULL THEN
    IF NEW.check_out < NEW.check_in THEN
      RAISE EXCEPTION 'check_out cannot be earlier than check_in';
    END IF;
    NEW.working_minutes = GREATEST(
      0,
      LEAST(1440, ROUND(EXTRACT(EPOCH FROM (NEW.check_out - NEW.check_in)) / 60.0)::INTEGER)
    );
    IF NEW.status IN ('present', 'late') THEN
      NEW.status = 'completed';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_employees_updated_at ON public.employees;
CREATE TRIGGER trg_employees_updated_at
  BEFORE UPDATE ON public.employees
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_attendance_updated_at ON public.attendance;
CREATE TRIGGER trg_attendance_updated_at
  BEFORE UPDATE ON public.attendance
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_attendance_metrics ON public.attendance;
CREATE TRIGGER trg_attendance_metrics
  BEFORE INSERT OR UPDATE ON public.attendance
  FOR EACH ROW EXECUTE FUNCTION public.sync_attendance_metrics();

DROP TRIGGER IF EXISTS trg_settings_updated_at ON public.attendance_settings;
CREATE TRIGGER trg_settings_updated_at
  BEFORE UPDATE ON public.attendance_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- Reporting View (Respects Caller RLS via security_invoker = true)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.attendance_report_view
WITH (security_invoker = true)
AS
SELECT
  a.id,
  a.employee_id,
  e.full_name AS employee_name,
  e.email AS employee_email,
  e.department,
  a.attendance_date,
  a.check_in,
  a.check_out,
  a.check_in_latitude,
  a.check_in_longitude,
  a.check_in_accuracy,
  a.check_out_latitude,
  a.check_out_longitude,
  a.check_out_accuracy,
  a.working_minutes,
  a.status,
  a.corrected_by_admin,
  a.correction_note,
  CASE
    WHEN a.check_in_latitude IS NOT NULL AND a.check_in_longitude IS NOT NULL
    THEN 'https://www.google.com/maps?q=' || a.check_in_latitude || ',' || a.check_in_longitude
    ELSE NULL
  END AS check_in_maps_url,
  CASE
    WHEN a.check_out_latitude IS NOT NULL AND a.check_out_longitude IS NOT NULL
    THEN 'https://www.google.com/maps?q=' || a.check_out_latitude || ',' || a.check_out_longitude
    ELSE NULL
  END AS check_out_maps_url
FROM public.attendance a
JOIN public.employees e ON e.id = a.employee_id;

-- ----------------------------------------------------------------------------
-- Row Level Security (RLS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.admins a
    WHERE (a.auth_user_id IS NOT NULL AND a.auth_user_id = auth.uid())
       OR (
         auth.jwt() ->> 'email' IS NOT NULL
         AND COALESCE((auth.jwt() ->> 'email_verified')::BOOLEAN, false) = true
         AND lower(trim(a.email)) = lower(trim(auth.jwt() ->> 'email'))
       )
  );
$$;

ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Employees: Admin-only access (Zero public/anonymous access)
DROP POLICY IF EXISTS "Admins full access to employees" ON public.employees;
CREATE POLICY "Admins full access to employees"
  ON public.employees
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Attendance: Admin-only direct access (Employees submit via server-side API only)
DROP POLICY IF EXISTS "Admins full access to attendance" ON public.attendance;
CREATE POLICY "Admins full access to attendance"
  ON public.attendance
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Admins: Read by admins; write only by super_admin
DROP POLICY IF EXISTS "Admins can read admins list" ON public.admins;
CREATE POLICY "Admins can read admins list"
  ON public.admins
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Super admins can manage admins" ON public.admins;
CREATE POLICY "Super admins can manage admins"
  ON public.admins
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.admins a
      WHERE a.role = 'super_admin'
        AND (
          (a.auth_user_id IS NOT NULL AND a.auth_user_id = auth.uid())
          OR (
            COALESCE((auth.jwt() ->> 'email_verified')::BOOLEAN, false) = true
            AND lower(trim(a.email)) = lower(trim(auth.jwt() ->> 'email'))
          )
        )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.admins a
      WHERE a.role = 'super_admin'
        AND (
          (a.auth_user_id IS NOT NULL AND a.auth_user_id = auth.uid())
          OR (
            COALESCE((auth.jwt() ->> 'email_verified')::BOOLEAN, false) = true
            AND lower(trim(a.email)) = lower(trim(auth.jwt() ->> 'email'))
          )
        )
    )
  );

-- Attendance Settings: Admin-only management
DROP POLICY IF EXISTS "Admins manage settings" ON public.attendance_settings;
CREATE POLICY "Admins manage settings"
  ON public.attendance_settings
  FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- Audit Logs: Admin read and append-only insert (no update/delete)
DROP POLICY IF EXISTS "Admins read audit logs" ON public.audit_logs;
CREATE POLICY "Admins read audit logs"
  ON public.audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_admin());

DROP POLICY IF EXISTS "Admins insert audit logs" ON public.audit_logs;
CREATE POLICY "Admins insert audit logs"
  ON public.audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_admin());

-- ----------------------------------------------------------------------------
-- Initial System Seed (Settings & Bootstrapped Super Admin)
-- ----------------------------------------------------------------------------
INSERT INTO public.attendance_settings (
  id, company_name, work_start_time, work_end_time,
  grace_period_minutes, timezone, require_location, max_accuracy_meters
)
VALUES (
  'default', 'شركة سفاري لحلول الاعمال', '09:00', '17:00',
  15, 'Africa/Cairo', true, 500
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.admins (email, role)
VALUES ('hr.kmlco@gmail.com', 'super_admin')
ON CONFLICT DO NOTHING;

-- ----------------------------------------------------------------------------
-- Explicit Role Privileges (Required for PostgREST / Supabase API access)
-- ----------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;
GRANT ALL PRIVILEGES ON ALL ROUTINES IN SCHEMA public TO postgres, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employees, public.attendance, public.admins, public.attendance_settings, public.audit_logs TO authenticated;
GRANT SELECT ON public.attendance_report_view TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

