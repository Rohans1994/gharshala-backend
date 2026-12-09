/**
 * Public, read-only content: research facts, NIOS subject weekend projects and NIOS centres.
 */
import {
  NIOS_SUBJECT_PROJECTS_CATALOG,
  type CatalogStageCode,
  type NiosSubjectProjectItem,
} from '../../data/niosSubjectProjectsCatalog';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import {
  mapFactRow,
  mapNiosCentreRow,
  mapSubjectProjectRow,
  type NiosCentreDto,
  type ResearchFactDto,
} from './content.mappers';
import { loadNiosCentresFromSeedCsv } from './niosCentresCsv';

// ---------------------------------------------------------------------------
// Research facts (`public.facts`)
// ---------------------------------------------------------------------------

/** Returns all research facts ordered by `display_order` (may be empty; the UI has a static fallback). */
export async function listResearchFacts(): Promise<ResearchFactDto[]> {
  const { data, error } = await supabaseAdmin
    .from('facts')
    .select(
      'id, display_order, stat, claim, homeschool_answer, source_name, source_url, region, section, reviewed_at'
    )
    .order('display_order', { ascending: true });

  if (error) throw ApiError.fromSupabase(error, 'Could not load research facts.');
  return (data ?? []).map((row) => mapFactRow(row as Record<string, unknown>));
}

// ---------------------------------------------------------------------------
// NIOS subject weekend projects (`public.nios_subject_projects`)
// ---------------------------------------------------------------------------

export interface SubjectProjectsResult {
  items: NiosSubjectProjectItem[];
  source: 'database' | 'catalog';
}

/**
 * Lists chapter-sequenced subject projects, optionally for one stage. If the table is empty the
 * bundled `NIOS_SUBJECT_PROJECTS_CATALOG` is served instead (seed with `npm run seed:nios-projects`).
 */
export async function listNiosSubjectProjects(stageCode?: CatalogStageCode): Promise<SubjectProjectsResult> {
  let query = supabaseAdmin
    .from('nios_subject_projects')
    .select(
      'id, project_key, stage_code, subject_code, subject_name, week_number, lesson_number, lesson_title, project_title, project_notes, pdf_url, page_anchor'
    )
    .order('week_number', { ascending: true })
    .order('lesson_number', { ascending: true });
  if (stageCode) query = query.eq('stage_code', stageCode);

  const { data, error } = await query;
  if (error) throw ApiError.fromSupabase(error, 'Could not load NIOS subject projects.');

  if (data && data.length > 0) {
    return {
      items: data.map((row) => mapSubjectProjectRow(row as Record<string, unknown>)),
      source: 'database',
    };
  }

  return {
    items: stageCode
      ? NIOS_SUBJECT_PROJECTS_CATALOG.filter((item) => item.stageCode === stageCode)
      : NIOS_SUBJECT_PROJECTS_CATALOG,
    source: 'catalog',
  };
}

// ---------------------------------------------------------------------------
// NIOS centres (`public.nios_centres`)
// ---------------------------------------------------------------------------

export interface NiosCentresResult {
  items: NiosCentreDto[];
  /** `database` = rows from public.nios_centres; `seed_csv` = table empty, served from bundled CSV. */
  source: 'database' | 'seed_csv';
  /** Number of rows in public.nios_centres (0 when served from the CSV). */
  totalInDatabase: number;
}

const CENTRES_PAGE_SIZE = 1000;
const CENTRES_CACHE_TTL_MS = 10 * 60 * 1000;
let centresCache: { value: NiosCentresResult; expiresAt: number } | null = null;
let centresInFlight: Promise<NiosCentresResult> | null = null;
let seedCsvCache: NiosCentreDto[] | null = null;

async function loadSeedCsvOnce(): Promise<NiosCentreDto[]> {
  if (!seedCsvCache) seedCsvCache = await loadNiosCentresFromSeedCsv();
  return seedCsvCache;
}

async function queryAllNiosCentres(): Promise<NiosCentresResult> {
  const { count, error: countError } = await supabaseAdmin
    .from('nios_centres')
    .select('centre_code', { count: 'exact', head: true });
  if (countError) throw ApiError.fromSupabase(countError, 'Could not load NIOS centres.');

  const totalRows = typeof count === 'number' ? count : 0;
  if (totalRows === 0) {
    try {
      return { items: await loadSeedCsvOnce(), source: 'seed_csv', totalInDatabase: 0 };
    } catch (err) {
      logger.error({ err }, 'nios_centres is empty and the seed CSV could not be read');
      return { items: [], source: 'seed_csv', totalInDatabase: 0 };
    }
  }

  const items: NiosCentreDto[] = [];
  for (let from = 0; from < totalRows; from += CENTRES_PAGE_SIZE) {
    const { data, error } = await supabaseAdmin
      .from('nios_centres')
      .select('*')
      .order('state', { ascending: true })
      .order('district', { ascending: true })
      .order('name', { ascending: true })
      .order('centre_code', { ascending: true })
      .range(from, from + CENTRES_PAGE_SIZE - 1);
    if (error) throw ApiError.fromSupabase(error, 'Could not load NIOS centres.');
    for (const row of data ?? []) items.push(mapNiosCentreRow(row as Record<string, unknown>));
    if (!data || data.length < CENTRES_PAGE_SIZE) break;
  }

  return { items, source: 'database', totalInDatabase: items.length };
}

/** Returns every NIOS centre (~9.5k rows). Cached in memory for 10 minutes; concurrent requests share one query. */
export async function listNiosCentres(): Promise<NiosCentresResult> {
  if (centresCache && centresCache.expiresAt > Date.now()) return centresCache.value;
  if (!centresInFlight) {
    centresInFlight = queryAllNiosCentres()
      .then((value) => {
        centresCache = { value, expiresAt: Date.now() + CENTRES_CACHE_TTL_MS };
        return value;
      })
      .finally(() => {
        centresInFlight = null;
      });
  }
  return centresInFlight;
}
