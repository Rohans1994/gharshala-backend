/**
 * Row -> DTO mappers for the public content module.
 *
 * Note: `ResearchFactDto` and `NiosCentreDto` intentionally keep the snake_case keys of the
 * UI types (`ResearchFact`, `NiosCentreRecord` in gharshala-ui/src/lib/api/types.ts), which
 * mirror the table columns. Subject projects use the camelCase `NiosSubjectProjectItem` shape.
 */
import type { CatalogStageCode, NiosSubjectProjectItem } from '../../data/niosSubjectProjectsCatalog';

type Row = Record<string, unknown>;

export type FactSection = 'india_schooling' | 'us_research' | 'balancing_note';

export interface ResearchFactDto {
  id: string;
  display_order: number;
  stat: string;
  claim: string;
  homeschool_answer: string;
  source_name: string;
  source_url: string;
  region: string;
  section: FactSection;
  reviewed_at: string;
}

export interface NiosCentreDto {
  id?: string;
  centre_kind: string;
  centre_code: string;
  name: string;
  state: string;
  district: string;
  regional_centre: string;
  geo_block: string;
  pincode: string;
  udise_code: string;
  project_type: string;
  project_type_meaning: string;
  access: string;
  centre_gender: string;
  offers_secondary: boolean;
  offers_senior_secondary: boolean;
  offers_obe_a: boolean;
  offers_obe_b: boolean;
  offers_obe_c: boolean;
  with_science: boolean;
  medium_of_instruction: string;
  seat_capacity: number | null;
  accreditation_year: number | null;
  renewal_status: string;
}

const str = (value: unknown, fallback = '') =>
  value === null || value === undefined || value === '' ? fallback : String(value);

export function mapFactRow(row: Row): ResearchFactDto {
  return {
    id: str(row.id),
    display_order: Number(row.display_order) || 0,
    stat: str(row.stat),
    claim: str(row.claim),
    homeschool_answer: str(row.homeschool_answer),
    source_name: str(row.source_name),
    source_url: str(row.source_url),
    region: str(row.region),
    section: str(row.section, 'india_schooling') as FactSection,
    reviewed_at: str(row.reviewed_at),
  };
}

export function mapSubjectProjectRow(row: Row): NiosSubjectProjectItem {
  return {
    id: str(row.project_key || row.id),
    stageCode: str(row.stage_code, 'LEVEL_B') as CatalogStageCode,
    subjectCode: str(row.subject_code),
    subjectName: str(row.subject_name),
    weekNumber: Number(row.week_number) || 1,
    lessonNumber: Number(row.lesson_number) || 1,
    lessonTitle: str(row.lesson_title),
    projectTitle: str(row.project_title),
    projectNotes: str(row.project_notes),
    pdfUrl: str(row.pdf_url),
    pageAnchor: typeof row.page_anchor === 'number' ? row.page_anchor : undefined,
  };
}

/** Inverse of `mapSubjectProjectRow`, used by the seed script. */
export function subjectProjectToRow(item: NiosSubjectProjectItem) {
  return {
    project_key: item.id,
    stage_code: item.stageCode,
    subject_code: item.subjectCode,
    subject_name: item.subjectName,
    week_number: item.weekNumber,
    lesson_number: item.lessonNumber,
    lesson_title: item.lessonTitle,
    project_title: item.projectTitle,
    project_notes: item.projectNotes,
    pdf_url: item.pdfUrl,
    page_anchor: item.pageAnchor ?? null,
  };
}

export function mapNiosCentreRow(row: Row): NiosCentreDto {
  return {
    id: row.id ? String(row.id) : undefined,
    centre_kind: str(row.centre_kind, 'study_centre'),
    centre_code: str(row.centre_code),
    name: str(row.name),
    state: str(row.state),
    district: str(row.district),
    regional_centre: str(row.regional_centre),
    geo_block: str(row.geo_block),
    pincode: str(row.pincode),
    udise_code: str(row.udise_code),
    project_type: str(row.project_type),
    project_type_meaning: str(row.project_type_meaning),
    access: str(row.access, 'open'),
    centre_gender: str(row.centre_gender),
    offers_secondary: Boolean(row.offers_secondary),
    offers_senior_secondary: Boolean(row.offers_senior_secondary),
    offers_obe_a: Boolean(row.offers_obe_a),
    offers_obe_b: Boolean(row.offers_obe_b),
    offers_obe_c: Boolean(row.offers_obe_c),
    with_science: Boolean(row.with_science),
    medium_of_instruction: str(row.medium_of_instruction),
    seat_capacity: typeof row.seat_capacity === 'number' ? row.seat_capacity : null,
    accreditation_year: typeof row.accreditation_year === 'number' ? row.accreditation_year : null,
    renewal_status: str(row.renewal_status),
  };
}
