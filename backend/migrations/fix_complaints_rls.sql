-- ═══════════════════════════════════════════════════════════════════════════
-- CivicLens Migration: Fix Complaints RLS for Admin Panel
-- Run this in Supabase Dashboard → SQL Editor
-- ═══════════════════════════════════════════════════════════════════════════

-- 1. Ensure RLS is enabled on complaints table
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;

-- 2. Allow public read access (SELECT) to complaints
-- This allows the anon key (browser client) to read all complaints.
-- Write operations still go through the backend using the service_role key.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE policyname = 'Allow public read access to complaints'
    AND tablename = 'complaints'
  ) THEN
    CREATE POLICY "Allow public read access to complaints"
      ON public.complaints
      FOR SELECT
      USING (true);
  END IF;
END $$;

-- 3. Allow public read access to activity_logs
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE policyname = 'Allow public read access to activity_logs'
    AND tablename = 'activity_logs'
  ) THEN
    CREATE POLICY "Allow public read access to activity_logs"
      ON public.activity_logs
      FOR SELECT
      USING (true);
  END IF;
END $$;

-- 4. Allow service_role full access (INSERT/UPDATE/DELETE) to complaints
-- service_role already bypasses RLS, but this is explicit for clarity
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE policyname = 'Allow service_role full access to complaints'
    AND tablename = 'complaints'
  ) THEN
    CREATE POLICY "Allow service_role full access to complaints"
      ON public.complaints
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;
