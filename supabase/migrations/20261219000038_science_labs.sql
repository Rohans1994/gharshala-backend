-- Science Lab: interactive experiments (catalogue), their how-to videos on Bunny Stream,
-- and each child's results. All three tables are backend-only (RLS denies direct access).
--
-- Apply in the Supabase SQL editor, then run:  notify pgrst, 'reload schema';

-- 1. Experiment catalogue ----------------------------------------------------------------
create table if not exists public.science_labs (
  id uuid primary key default gen_random_uuid(),
  -- Folder name under gharshala-ui/public/labs/, e.g. 'soil-water'.
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 60),
  stage_code text not null check (stage_code in ('LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10')),
  -- NIOS subject code and lesson (chapter) the experiment comes from, e.g. B102 lesson 8.
  subject_code text not null check (subject_code ~ '^[A-Z]?[0-9]{3}$'),
  lesson_number integer not null check (lesson_number between 1 and 60),
  title_en text not null check (char_length(title_en) between 1 and 120),
  title_hi text not null check (char_length(title_hi) between 1 and 120),
  source_en text not null check (char_length(source_en) between 1 and 120),
  source_hi text check (source_hi is null or char_length(source_hi) <= 120),
  blurb_en text not null check (char_length(blurb_en) between 1 and 400),
  blurb_hi text check (blurb_hi is null or char_length(blurb_hi) <= 400),
  skills_en text[] not null default '{}',
  skills_hi text[] not null default '{}',
  minutes integer not null default 15 check (minutes between 1 and 120),
  -- Path of the experiment page in the web app.
  entry_path text not null check (entry_path ~ '^/labs/[a-z0-9-]+/index\.html$'),
  -- public: anyone can open it; members: signed-in parents only.
  visibility text not null default 'members' check (visibility in ('public', 'members')),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  sort_order integer not null default 100,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.science_labs is
  'Science Lab experiments (catalogue). The experiment pages live in gharshala-ui/public/labs/<slug>/. Backend only.';

create index if not exists idx_science_labs_list on public.science_labs (status, stage_code, sort_order);

-- 2. How-to videos (one per experiment and language) on Bunny Stream -----------------------
create table if not exists public.science_lab_videos (
  id uuid primary key default gen_random_uuid(),
  lab_id uuid not null references public.science_labs(id) on delete cascade,
  language text not null check (language ~ '^[a-z]{2}$'),
  title text not null check (char_length(title) between 1 and 200),
  duration_seconds integer check (duration_seconds is null or duration_seconds >= 0),
  provider text not null default 'bunny' check (provider in ('bunny')),
  provider_library_id text,
  provider_video_id text not null,
  source_file_name text,
  status text not null default 'processing'
    check (status in ('processing', 'published', 'failed', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint science_lab_videos_lab_language_key unique (lab_id, language),
  constraint science_lab_videos_provider_video_key unique (provider, provider_video_id)
);

comment on table public.science_lab_videos is
  'How-to videos for Science Lab experiments, hosted on Bunny Stream (signed player links). Backend only.';

-- 3. Each child's results ---------------------------------------------------------------
create table if not exists public.science_lab_attempts (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.users(id) on delete cascade,
  kid_id uuid not null references public.kids(id) on delete cascade,
  lab_id uuid not null references public.science_labs(id) on delete cascade,
  -- test: the main experiment; challenge: the game tab (mystery bottles, farmer's choice, food helper).
  mode text not null check (mode in ('test', 'challenge')),
  -- What the child chose and what happened, e.g. {"indicator":"blue","liquid":"lemon","guess":"acid"}.
  input jsonb not null default '{}'::jsonb check (jsonb_typeof(input) = 'object' and pg_column_size(input) <= 2048),
  outcome jsonb not null default '{}'::jsonb check (jsonb_typeof(outcome) = 'object' and pg_column_size(outcome) <= 2048),
  correct boolean,
  created_at timestamptz not null default now()
);

comment on table public.science_lab_attempts is
  'Results a child gets in a Science Lab experiment (saved for signed-in parents only). Backend only.';

create index if not exists idx_science_lab_attempts_kid on public.science_lab_attempts (kid_id, lab_id, created_at desc);

-- 4. Row level security: backend (service role) only ------------------------------------
alter table public.science_labs enable row level security;
alter table public.science_lab_videos enable row level security;
alter table public.science_lab_attempts enable row level security;

drop policy if exists "Deny direct access to science_labs" on public.science_labs;
create policy "Deny direct access to science_labs" on public.science_labs
  for all to anon, authenticated using (false) with check (false);

drop policy if exists "Deny direct access to science_lab_videos" on public.science_lab_videos;
create policy "Deny direct access to science_lab_videos" on public.science_lab_videos
  for all to anon, authenticated using (false) with check (false);

drop policy if exists "Deny direct access to science_lab_attempts" on public.science_lab_attempts;
create policy "Deny direct access to science_lab_attempts" on public.science_lab_attempts
  for all to anon, authenticated using (false) with check (false);

-- 5. The first three experiments: open to everyone -----------------------------------------
insert into public.science_labs
  (slug, stage_code, subject_code, lesson_number, title_en, title_hi, source_en, source_hi, blurb_en, blurb_hi,
   skills_en, skills_hi, minutes, entry_path, visibility, status, sort_order)
values
  ('balanced-thali', 'LEVEL_A', 'A102', 8,
   'Is my thali balanced?', 'क्या मेरी थाली संतुलित है?',
   'EVS · Lesson 8 · Food', 'पर्यावरण · पाठ 8 · भोजन',
   'Fill a thali with roti, dal, rice, sabzi, fruits and more. Guess if it is balanced, then watch the energy, growth and protection bars fill.',
   'थाली में रोटी, दाल, चावल, सब्ज़ी, फल और बहुत कुछ रखो। अनुमान लगाओ कि वह संतुलित है या नहीं, फिर ऊर्जा, बढ़त और सुरक्षा की पट्टियाँ भरते देखो।',
   array['Three kinds of food', 'Balanced meal', 'Food helper game'],
   array['तीन तरह का भोजन', 'संतुलित भोजन', 'भोजन सहायक खेल'],
   10, '/labs/balanced-thali/index.html', 'public', 'published', 10),
  ('soil-water', 'LEVEL_B', 'B102', 8,
   'Which soil holds water?', 'कौन-सी मिट्टी पानी रोकती है?',
   'EVS · Lesson 8 · Soil and Crops', 'पर्यावरण · पाठ 8 · मिट्टी और फ़सलें',
   'Pour water through sandy, alluvial and clay soil and see how much drips out. Then help a farmer pick the right soil for each crop.',
   'बलुई, जलोढ़ और चिकनी मिट्टी में पानी डालो और देखो कितना टपकता है। फिर हर फ़सल के लिए सही मिट्टी चुनने में किसान की मदद करो।',
   array['Predict and test', 'Sandy, alluvial, clay soil', 'Farmer''s choice game'],
   array['अनुमान और जाँच', 'बलुई, जलोढ़, चिकनी मिट्टी', 'किसान का चुनाव खेल'],
   15, '/labs/soil-water/index.html', 'public', 'published', 20),
  ('indicator-test', 'LEVEL_C', 'C105', 8,
   'Is it an acid or a base?', 'यह अम्ल है या क्षार?',
   'Science · Chapter 8 · 8.4 Acids and bases', 'विज्ञान · अध्याय 8 · 8.4 अम्ल और क्षार',
   'Dip blue and red litmus, turmeric paper and china rose into lemon juice, soap water and more. Guess first, then watch the colour change.',
   'नीले और लाल लिटमस, हल्दी पत्र और गुड़हल को नींबू के रस, साबुन के पानी और दूसरे तरल में डुबाओ। पहले अनुमान लगाओ, फिर रंग बदलते देखो।',
   array['Predict and test', 'Litmus, turmeric, china rose', 'Mystery bottles challenge'],
   array['अनुमान और जाँच', 'लिटमस, हल्दी, गुड़हल', 'रहस्यमयी बोतलों की चुनौती'],
   15, '/labs/indicator-test/index.html', 'public', 'published', 30)
on conflict (slug) do nothing;

notify pgrst, 'reload schema';
