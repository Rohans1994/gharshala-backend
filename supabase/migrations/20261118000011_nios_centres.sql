-- ============================================================================
-- Migration: 20261118000011_nios_centres.sql
-- Purpose: Store NIOS Accredited Study Centres (AIs) and OBE Agencies across
--          India from nios_centres_all_india_95196fb8.csv
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.nios_centres (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  centre_kind text NOT NULL,
  centre_code text NOT NULL UNIQUE,
  name text NOT NULL,
  state text NOT NULL,
  district text NOT NULL,
  regional_centre text DEFAULT '',
  geo_block text DEFAULT '',
  pincode text DEFAULT '',
  udise_code text DEFAULT '',
  project_type text DEFAULT '',
  project_type_meaning text DEFAULT '',
  access text DEFAULT 'open',
  centre_gender text DEFAULT '',
  offers_secondary boolean DEFAULT false,
  offers_senior_secondary boolean DEFAULT false,
  offers_obe_a boolean DEFAULT false,
  offers_obe_b boolean DEFAULT false,
  offers_obe_c boolean DEFAULT false,
  with_science boolean DEFAULT false,
  medium_of_instruction text DEFAULT '',
  seat_capacity integer,
  accreditation_year integer,
  renewal_status text DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_nios_centres_state_district
  ON public.nios_centres (state, district);

CREATE INDEX IF NOT EXISTS idx_nios_centres_kind_access
  ON public.nios_centres (centre_kind, access);

CREATE INDEX IF NOT EXISTS idx_nios_centres_pincode
  ON public.nios_centres (pincode);

ALTER TABLE public.nios_centres ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow public read access to nios_centres" ON public.nios_centres;
CREATE POLICY "Allow public read access to nios_centres"
  ON public.nios_centres
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Allow insert for seeding nios_centres" ON public.nios_centres;
CREATE POLICY "Allow insert for seeding nios_centres"
  ON public.nios_centres
  FOR INSERT
  WITH CHECK (true);

DROP POLICY IF EXISTS "Allow update for syncing nios_centres" ON public.nios_centres;
CREATE POLICY "Allow update for syncing nios_centres"
  ON public.nios_centres
  FOR UPDATE
  USING (true)
  WITH CHECK (true);
