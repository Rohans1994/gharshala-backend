-- ============================================================================
-- GharShala Migration 02: Public `facts` Table for "Why families consider homeschooling"
-- Every number links to its official source.
-- RLS enabled: Public read-only access (`select` for `anon` and `authenticated`),
-- no client-side write access.
-- ============================================================================

create table if not exists public.facts (
  id uuid primary key default gen_random_uuid(),
  display_order integer not null default 1,
  stat text not null,
  claim text not null,
  homeschool_answer text not null,
  source_name text not null,
  source_url text not null,
  region text not null,
  section text not null check (section in ('india_schooling', 'us_research', 'balancing_note')),
  reviewed_at date not null default '2026-11-01',
  created_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.facts enable row level security;

-- Read-only policy for public / parents viewing the research page
drop policy if exists "Public can read verified research facts" on public.facts;
create policy "Public can read verified research facts"
  on public.facts for select
  to anon, authenticated
  using (true);

-- Clear existing seed rows if re-running migration idempotently
delete from public.facts;

-- Seed the exact verified research rows
insert into public.facts (
  display_order,
  stat,
  claim,
  homeschool_answer,
  source_name,
  source_url,
  region,
  section,
  reviewed_at
) values
  (
    1,
    '44.8%',
    'Rural Class 5 children who can read a Class 2 text',
    'Mastery-based pace',
    'ASER 2024',
    'https://asercentre.org/',
    'India-rural',
    'india_schooling',
    '2026-11-01'
  ),
  (
    2,
    '30.7%',
    'Rural Class 5 children who can do division',
    'Mastery-based pace',
    'ASER 2024',
    'https://asercentre.org/',
    'India-rural',
    'india_schooling',
    '2026-11-01'
  ),
  (
    3,
    '27% (30.7% urban, 38.1% at secondary)',
    'Students taking private coaching',
    'Spend on one-on-one learning',
    'NSO CMS Education 2025',
    'https://www.mospi.gov.in/',
    'India',
    'india_schooling',
    '2026-11-01'
  ),
  (
    4,
    '~10x',
    'Private vs government school cost per student',
    'Spend on one-on-one learning',
    'NSO CMS Education 2025',
    'https://www.mospi.gov.in/',
    'India',
    'india_schooling',
    '2026-11-01'
  ),
  (
    5,
    '81%',
    'Class 6-12 students anxious about studies, exams, results',
    'Own pace, no ranking',
    'NCERT Manodarpan 2022',
    'https://manodarpan.education.gov.in/',
    'India',
    'india_schooling',
    '2026-11-01'
  ),
  (
    6,
    '9.83 lakh',
    'Vacant teacher posts (1 in 7)',
    'One adult per one or two children',
    'UDISE+ 2024-25',
    'https://udiseplus.gov.in/',
    'India',
    'india_schooling',
    '2026-11-01'
  ),
  (
    7,
    '25-29 points',
    'Homeschoolers above national norms in 5 subjects',
    '-',
    'Peabody Journal of Education 2026',
    'https://www.tandfonline.com/journals/hpje20',
    'US',
    'us_research',
    '2026-11-01'
  ),
  (
    8,
    '64%',
    'Peer-reviewed studies on social development favouring homeschoolers',
    '-',
    'NHERI',
    'https://www.nheri.org/research-facts-on-homeschooling/',
    'US',
    'us_research',
    '2026-11-01'
  ),
  (
    9,
    '3.4%',
    'US children homeschooled in 2023 (2.8% in 2019)',
    '-',
    'NCES',
    'https://nces.ed.gov/fastfacts/display.asp?id=91',
    'US',
    'us_research',
    '2026-11-01'
  ),
  (
    10,
    '73%',
    'Students in the NCERT survey who reported being satisfied with their school life',
    'Homeschooling can match or beat school when parents stay engaged',
    'NCERT Manodarpan 2022',
    'https://manodarpan.education.gov.in/',
    'India',
    'balancing_note',
    '2026-11-01'
  );
