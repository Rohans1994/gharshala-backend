/**
 * NIOS OBE & Secondary Subject-Specific Weekend Projects Catalog (Approach A)
 *
 * Extracted from the official NIOS Open Basic Education (OBE) Self-Learning Material (SLM) PDFs
 * and IKT/Vocational portals for Level A, Level B, Level C, and Secondary (Class 10).
 *
 * SLM book subjects (A102–A104, B102–B104, C102–C105, C109) use the real lessons of the NIOS
 * books and one reviewed weekend project per lesson, generated into niosSlmBookCatalog.ts by
 * gharshala-backend/scripts/buildNiosSlmCatalog.ts. IKT/vocational and Secondary subjects use the
 * hand-written projects below. Weekend projects follow the weekday lesson pacing
 * (selectDynamicWeekendProjectsForWeek).
 */

import { SLM_BOOK_LESSONS, SLM_BOOK_PROJECTS } from './niosSlmBookCatalog';
import { MARATHI_BOOK_URLS, MARATHI_LESSONS, MARATHI_LESSON_LINKS, MARATHI_PROJECTS } from './balbharatiMarathiCatalog';

export type CatalogStageCode = 'LEVEL_A' | 'LEVEL_B' | 'LEVEL_C' | 'SECONDARY_10';

export interface NiosSubjectProjectItem {
  id: string;
  stageCode: CatalogStageCode;
  subjectCode: string;
  subjectName: string;
  weekNumber: number; // 1..4 chapter progression per subject
  lessonNumber: number;
  lessonTitle: string;
  projectTitle: string;
  projectNotes: string;
  pdfUrl: string;
  pageAnchor?: number;
}

export const NIOS_SUBJECT_PDF_URLS: Record<string, string> = {
  // Marathi (A111 / B111 / C111): no NIOS book; the level's first Balbharati class book.
  ...MARATHI_BOOK_URLS,
  // Level A
  // Hindi language book (written in Hindi; language books have no English-medium edition)
  A101: 'https://nios.ac.in/media/documents/OBE_SLM/SLM%20Hindi%20A%20level.pdf',
  A102: 'https://nios.ac.in/media/documents/OBE_SLM/EVS_Level_A_english_medium.pdf',
  A103: 'https://nios.ac.in/media/documents/OBE_SLM/Math_Level_A_english_medium.pdf',
  A104: 'https://nios.ac.in/media/documents/OBE_SLM/Basic_Computer-skills_Level_A_english_medium.pdf',
  A116: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/level_a_sanskrit_a148.aspx',
  A145: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/indian_knowledge_tradition_level_a_veda_a145.aspx',
  A146: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/vijnana-(a146).aspx',
  A147: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/yoga-a147.aspx',
  A148: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/level_a_sanskrit_a148.aspx',
  A149: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/vocational-skills-(a149).aspx',

  // Level B
  // Hindi language book (written in Hindi)
  B101: 'https://nios.ac.in/media/documents/OBE_SLM/SLM%20OBE-B-Level-Hindi.pdf',
  B102: 'https://nios.ac.in/media/documents/OBE_SLM/EVS_Level_B_FINAL_english_medium.pdf',
  B103: 'https://nios.ac.in/media/documents/OBE_SLM/Math_Level_B_english_medium.pdf',
  B104: 'https://nios.ac.in/media/documents/OBE_SLM/basic_computer_level_b.pdf',
  B116: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/sanskrit-(b148).aspx',
  B145: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/veda_(b145).aspx',
  B146: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/vijnana-(b146).aspx',
  B147: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/yoga-(b147).aspx',
  B148: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/sanskrit-(b148).aspx',
  B149: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/vocational-skills-(b149).aspx',

  // Level C
  // Hindi language book (written in Hindi)
  C101: 'https://nios.ac.in/media/documents/OBE_SLM/C%20101%20Hindi.pdf',
  C102: 'https://nios.ac.in/media/documents/OBE_SLM/Social_Science_Level_C.pdf',
  C103: 'https://nios.ac.in/media/documents/OBE_SLM/Math_C_level_103.pdf',
  C104: 'https://nios.ac.in/media/documents/OBE_SLM/Basic_computer_skills_Level%20C.pdf',
  C105: 'https://nios.ac.in/media/documents/OBE_SLM/Science_Level_C.pdf',
  C109: 'https://www.nios.ac.in/media/documents/OBE_SLM/OBEEnglish_LevelC.pdf',
  'C-ENG': 'https://www.nios.ac.in/media/documents/OBE_SLM/OBEEnglish_LevelC.pdf',
  C116: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/sanskrit-(c148).aspx',
  C145: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/veda-(c145).aspx',
  C146: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/vijnana-(c146).aspx',
  C147: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/yoga-(c147).aspx',
  C148: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/sanskrit-(c148).aspx',
  C149: 'https://nios.ac.in/departmentsunits/academic/open-basic-education-(obe)/vocational-skills-(c149).aspx',

  // Secondary Class 10
  'NIOS 211': 'https://nios.ac.in/online-course-material/secondary-courses/mathematics-(211)-syllabus.aspx',
  'NIOS 212': 'https://nios.ac.in/online-course-material/secondary-courses/Science-and-Technology-(212)-Syllabus.aspx',
  'NIOS 202': 'https://nios.ac.in/online-course-material/secondary-courses/english-(202)-syllabus.aspx',
  'NIOS 213': 'https://nios.ac.in/online-course-material/secondary-courses/Social-Science-(213)-Syllabus.aspx',
  'NIOS 229': 'https://nios.ac.in/online-course-material/secondary-courses/data-entry-operations-(229)-syllabus.aspx',
  'NIOS 214/215': 'https://nios.ac.in/online-course-material/secondary-courses/economics-(214)-syllabus.aspx',
  'NIOS 223/225': 'https://nios.ac.in/online-course-material/secondary-courses/painting-(225)-syllabus.aspx',
};

/** Hand-written projects for subjects without an SLM book extraction (IKT/vocational, Secondary). */
const HAND_WRITTEN_PROJECTS: NiosSubjectProjectItem[] = [
  // ==========================================================================
  // LEVEL A (Classes I–III Equivalent · Ages 5–7)
  // ==========================================================================

  // A145–A149 — IKT & Vocational Skills (Level A)
  {
    id: 'proj-A145-w1',
    stageCode: 'LEVEL_A',
    subjectCode: 'A145',
    subjectName: 'IKT & Vocational (A145–A149)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'A146 Vijnana & A149 Vocational: Panchamahabhuta & Clay Modelling',
    projectTitle: 'Vijnana & Vocational (A146 / A149 · Mod 1): Five Elements Nature Tray & Clay Fruit Basket',
    projectNotes: 'Extracted from NIOS Level A Vijnana (A146) & Vocational (A149) modules: Assemble soil, water, leaf, and clay models of seasonal fruits.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.A146,
  },
  {
    id: 'proj-A145-w2',
    stageCode: 'LEVEL_A',
    subjectCode: 'A145',
    subjectName: 'IKT & Vocational (A145–A149)',
    weekNumber: 2,
    lessonNumber: 2,
    lessonTitle: 'A116 Sanskrit & A145 Veda: Picture Chitra-Kosh & Gratitude Tales',
    projectTitle: 'Sanskrit & Veda (A116 / A145 · Mod 2): Bilingual Animal/Fruit Flashcards & Shloka Recitation',
    projectNotes: 'Extracted from NIOS Level A Sanskrit (A116) & Veda (A145) modules: Illustrate 12 Sanskrit nature words (Gajah, Mayurah, Phalam) with audio/family recitation.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.A116,
  },
  {
    id: 'proj-A145-w3',
    stageCode: 'LEVEL_A',
    subjectCode: 'A145',
    subjectName: 'IKT & Vocational (A145–A149)',
    weekNumber: 3,
    lessonNumber: 3,
    lessonTitle: 'A147 Yoga & A149 Vocational: Nature Asanas & Paper Origami',
    projectTitle: 'Yoga & Craft (A147 / A149 · Mod 3): Vrikshasana Sequence Log & Origami Boat/Bird Collage',
    projectNotes: 'Extracted from NIOS Level A Yoga (A147) & Vocational (A149) modules: Practice 5 nature-inspired yoga postures and craft an origami scene.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.A147,
  },
  {
    id: 'proj-A145-w4',
    stageCode: 'LEVEL_A',
    subjectCode: 'A145',
    subjectName: 'IKT & Vocational (A145–A149)',
    weekNumber: 4,
    lessonNumber: 4,
    lessonTitle: 'A146 Vijnana & A149 Vocational: Medicinal Herbs & Kitchen Sowing',
    projectTitle: 'Vocational & Vijnana (A149 / A146 · Mod 4): Window-Sill Coriander/Methi Microgreens Pot',
    projectNotes: 'Extracted from NIOS Level A Vocational Skills (A149): Sow fenugreek/coriander seeds in a recycled pot and log daily sprouting height for 7 days.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.A149,
  },

  // ==========================================================================
  // LEVEL B (Classes IV–V Equivalent · Ages 8–10)
  // ==========================================================================

  // B145–B149 — IKT & Vocational Skills (Level B)
  {
    id: 'proj-B145-w1',
    stageCode: 'LEVEL_B',
    subjectCode: 'B145',
    subjectName: 'IKT & Vocational (B145–B149)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'B146 Vijnana: Indian Astronomy, Lunar Tithis & Solar Shadow Stick',
    projectTitle: 'Vijnana (B146 · Mod 1): Gnomon Sun-Shadow Clock & Lunar Phase Observation Log',
    projectNotes: 'Extracted from NIOS Level B Vijnana (B146): Measure hourly shadow lengths of a vertical stick from 9 AM to 4 PM and chart moon phases.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.B146,
  },
  {
    id: 'proj-B145-w2',
    stageCode: 'LEVEL_B',
    subjectCode: 'B145',
    subjectName: 'IKT & Vocational (B145–B149)',
    weekNumber: 2,
    lessonNumber: 2,
    lessonTitle: 'B149 Vocational & B146 Vijnana: Stepwell Water Architecture & Frame Weaving',
    projectTitle: 'Vocational & Vijnana (B149 / B146 · Mod 2): Cardboard Frame Loom Mat & Stepwell Model',
    projectNotes: 'Extracted from NIOS Level B Vocational Skills (B149) & Vijnana (B146): Weave a coasters mat on a notched cardboard loom using warp/weft yarn.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.B149,
  },
  {
    id: 'proj-B145-w3',
    stageCode: 'LEVEL_B',
    subjectCode: 'B145',
    subjectName: 'IKT & Vocational (B145–B149)',
    weekNumber: 3,
    lessonNumber: 3,
    lessonTitle: 'B116 Sanskrit & B145 Veda: Panchatantra Samvada & Bhumi Sukta Ecology',
    projectTitle: 'Sanskrit & Veda (B116 / B145 · Mod 3): Illustrated Panchatantra Comic in Sanskrit',
    projectNotes: 'Extracted from NIOS Level B Sanskrit (B116) & Veda (B145): Illustrate a Panchatantra story with Lat-Lakara (present tense) Sanskrit speech bubbles.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.B116,
  },
  {
    id: 'proj-B145-w4',
    stageCode: 'LEVEL_B',
    subjectCode: 'B145',
    subjectName: 'IKT & Vocational (B145–B149)',
    weekNumber: 4,
    lessonNumber: 4,
    lessonTitle: 'B147 Yoga & B149 Vocational: 12-Step Surya Namaskar & No-Fire Nutrition',
    projectTitle: 'Yoga & Vocational (B147 / B149 · Mod 4): Surya Namaskar Posture Chart & Sprouted Salad Lab',
    projectNotes: 'Extracted from NIOS Level B Yoga (B147) & Vocational (B149): Prepare a nutritious no-fire sprouted moong/pomegranate bowl and log the 12 Surya Namaskar steps.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.B147,
  },

  // ==========================================================================
  // LEVEL C (Classes VI–VIII Equivalent · Ages 11–13)
  // ==========================================================================

  // C145–C149 — IKT & Vocational Skills (Level C)
  {
    id: 'proj-C145-w1',
    stageCode: 'LEVEL_C',
    subjectCode: 'C145',
    subjectName: 'IKT & Vocational (C145–C149)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'C146 Vijnana: Aryabhata Pi Approximation, Sine Tables & Ancient Metallurgy',
    projectTitle: 'Vijnana (C146 · Mod 1): Circumference-to-Diameter Pi Verification & Iron Pillar Study',
    projectNotes: 'Extracted from NIOS Level C Vijnana (C146): Measure 5 circular objects to verify Aryabhata’s π ≈ 3.1416 ratio and document corrosion-resistant metallurgy.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.C146,
  },
  {
    id: 'proj-C145-w2',
    stageCode: 'LEVEL_C',
    subjectCode: 'C145',
    subjectName: 'IKT & Vocational (C145–C149)',
    weekNumber: 2,
    lessonNumber: 2,
    lessonTitle: 'C149 Vocational Skills: Solar Lamp / LED Circuit & Pattern Drafting',
    projectTitle: 'Vocational (C149 · Mod 2): Rechargeable Solar/LED Desk Lamp & Stitch Sampler',
    projectNotes: 'Extracted from NIOS Level C Vocational Skills (C149): Assemble a basic solar/USB LED reading lamp and draft a scaled garment pocket pattern.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.C149,
  },
  {
    id: 'proj-C145-w3',
    stageCode: 'LEVEL_C',
    subjectCode: 'C145',
    subjectName: 'IKT & Vocational (C145–C149)',
    weekNumber: 3,
    lessonNumber: 3,
    lessonTitle: 'C116 Sanskrit & C145 Veda: Hitopadesha Subhashitani, Sandhi & Vedanga Ethics',
    projectTitle: 'Sanskrit & Veda (C116 / C145 · Mod 3): Hitopadesha Story Translation & Sandhi Wheel',
    projectNotes: 'Extracted from NIOS Level C Sanskrit (C116) & Veda (C145): Create a Sandhi-Viccheda reference wheel and translate a Hitopadesha passage with moral commentary.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.C116,
  },
  {
    id: 'proj-C145-w4',
    stageCode: 'LEVEL_C',
    subjectCode: 'C145',
    subjectName: 'IKT & Vocational (C145–C149)',
    weekNumber: 4,
    lessonNumber: 4,
    lessonTitle: 'C147 Yoga: Ashtanga Yoga Limbs, Pranayama & Adolescent Focus Routine',
    projectTitle: 'Yoga (C147 · Mod 4): 20-Minute Ashtanga Asana & Nadi-Shodhana Breathwork Protocol',
    projectNotes: 'Extracted from NIOS Level C Yoga (C147): Design and log a 7-day morning Asana + Pranayama concentration routine with resting heart-rate tracking.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS.C147,
  },

  // ==========================================================================
  // SECONDARY CLASS 10 (NIOS Board Certification Track · Ages 14–16)
  // ==========================================================================
  {
    id: 'proj-212-w1',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 212',
    subjectName: 'Science & Technology (NIOS 212)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'Module 1–2: Measurement, Laws of Motion & Chemical Reactions',
    projectTitle: 'NIOS 212 Science (Lab 1): Pendulum Time-Period Verification & TMA Experiment 1',
    projectNotes: 'Aligned to NIOS Secondary 212 Practical Manual: Plot L vs T² for a simple pendulum to calculate acceleration due to gravity (g) for the lab record book.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 212'],
  },
  {
    id: 'proj-212-w2',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 212',
    subjectName: 'Science & Technology (NIOS 212)',
    weekNumber: 2,
    lessonNumber: 15,
    lessonTitle: 'Module 4: Light Optics, Ohm’s Law & Magnetic Effects of Current',
    projectTitle: 'NIOS 212 Science (Lab 2): Convex Lens Focal Length & Ohm’s Law V-I Graph Practical',
    projectNotes: 'Aligned to NIOS Secondary 212 Practical Manual: Determine focal length of a converging lens and verify V = IR across Nichrome wire.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 212'],
  },
  {
    id: 'proj-211-w1',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 211',
    subjectName: 'Mathematics (NIOS 211)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'Module 1–3: Algebra, Quadratic Equations & Arithmetic Progressions',
    projectTitle: 'NIOS 211 Maths (Lab 1): Quadratic Parabola Graphing & AP Sum Verification Portfolio',
    projectNotes: 'Aligned to NIOS Secondary 211 Practical Manual & 20% TMA: Plot quadratic roots graphically and verify the sum of first n natural numbers.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 211'],
  },
  {
    id: 'proj-211-w2',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 211',
    subjectName: 'Mathematics (NIOS 211)',
    weekNumber: 2,
    lessonNumber: 20,
    lessonTitle: 'Module 5–6: Trigonometry Clinometer & Mensuration Volumes',
    projectTitle: 'NIOS 211 Maths (Lab 2): Clinometer Building-Height Audit &Right-Circular Cone Lab',
    projectNotes: 'Aligned to NIOS Secondary 211 Practical Manual: Build a protractor clinometer to find building elevation angles and calculate height via tan(θ).',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 211'],
  },
  {
    id: 'proj-213-w1',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 213',
    subjectName: 'Social Science (NIOS 213)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'Module 1–2: Modern World History, Indian Resources & Constitutional Governance',
    projectTitle: 'NIOS 213 Social Science (TMA 1): Local Electoral & Resource Mapping Dossier',
    projectNotes: 'Aligned to NIOS Secondary 213 Internal TMA (20% weightage): Complete Map Work portfolio and local governance field report.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 213'],
  },
  {
    id: 'proj-202-w1',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 202',
    subjectName: 'English (NIOS 202)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'Module 1–3: Critical Reading, Official Correspondence & Report Writing',
    projectTitle: 'NIOS 202 English (TMA 1): Investigative Report, Formal Dossier & Timed Section-A Audit',
    projectNotes: 'Aligned to NIOS Secondary 202 Internal TMA: Draft a formal investigative report and complete timed unseen comprehension analysis.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 202'],
  },
  {
    id: 'proj-229-w1',
    stageCode: 'SECONDARY_10',
    subjectCode: 'NIOS 229',
    subjectName: 'Data Entry / Coding (NIOS 229)',
    weekNumber: 1,
    lessonNumber: 1,
    lessonTitle: 'Practical Examination Track: Spreadsheets, Mail Merge & Presentation',
    projectTitle: 'NIOS 229 Data Entry (60-Mark Practical): Automated Invoice Sheet & Mail-Merge Build',
    projectNotes: 'Aligned to NIOS 229 60% Practical Exam syllabus: Build a formula-driven invoice workbook and mail-merge directory.',
    pdfUrl: NIOS_SUBJECT_PDF_URLS['NIOS 229'],
  },
];

/**
 * All weekend projects: one per real lesson for the NIOS SLM book subjects (generated from the
 * reviewed drafts, see niosSlmBookCatalog.ts) plus the hand-written IKT/vocational and Secondary ones.
 */
export const NIOS_SUBJECT_PROJECTS_CATALOG: NiosSubjectProjectItem[] = [
  ...SLM_BOOK_PROJECTS,
  // Marathi: our own projects for the Balbharati second-language lessons.
  ...MARATHI_PROJECTS,
  ...HAND_WRITTEN_PROJECTS,
];

/**
 * The published catalog (database) plus bundled projects of subjects it does not have yet
 * (e.g. Marathi), so a subject is never left without weekend projects.
 */
export function withBundledProjects(items: NiosSubjectProjectItem[]): NiosSubjectProjectItem[] {
  if (items === NIOS_SUBJECT_PROJECTS_CATALOG) return items;
  const present = new Set(items.map((i) => `${i.stageCode}|${i.subjectCode}`));
  const extra = NIOS_SUBJECT_PROJECTS_CATALOG.filter((i) => !present.has(`${i.stageCode}|${i.subjectCode}`));
  return extra.length ? [...items, ...extra] : items;
}

/**
 * Maps a stage code + subject selection string (either level-specific like "Science (C105)"
 * or generic like "Science & Technology") to its canonical NIOS `subjectCode` for that stage.
 */
export function mapSelectedSubjectToStageCode(
  stageCode: CatalogStageCode,
  rawSubject: string
): string | null {
  const s = rawSubject.trim().toLowerCase();
  if (!s) return null;

  const prefix =
    stageCode === 'LEVEL_A'
      ? 'A'
      : stageCode === 'LEVEL_B'
      ? 'B'
      : stageCode === 'LEVEL_C'
      ? 'C'
      : 'NIOS';

  if (stageCode === 'SECONDARY_10') {
    if (s.includes('211') || s.includes('math')) return 'NIOS 211';
    if (s.includes('212') || s.includes('science') || s.includes('evs')) return 'NIOS 212';
    if (s.includes('202') || s.includes('english')) return 'NIOS 202';
    if (s.includes('213') || s.includes('social')) return 'NIOS 213';
    if (s.includes('229') || s.includes('computer') || s.includes('data entry') || s.includes('coding'))
      return 'NIOS 229';
    return 'NIOS 212';
  }

  // Check explicit subject codes first
  // Science: its own subject (C105) at Level C; taught through EVS (A102/B102) at Levels A & B.
  if (s.includes('105') || (s.includes('science') && !s.includes('social'))) {
    return stageCode === 'LEVEL_C' ? 'C105' : `${prefix}102`;
  }
  if (s.includes('102') || s.includes('evs') || s.includes('environmental') || s.includes('social')) {
    return `${prefix}102`;
  }
  if (s.includes('103') || s.includes('math')) {
    return `${prefix}103`;
  }
  if (s.includes('104') || s.includes('computer') || s.includes('data entry') || s.includes('coding')) {
    return `${prefix}104`;
  }
  // Marathi (111): Balbharati-based lessons and projects at Levels A–C.
  if (/\b[abc]?111\b/.test(s) || s.includes('marathi') || s.includes('मराठी')) {
    return `${prefix}111`;
  }
  if (s.includes('109') || s.includes('-eng') || s.includes('english') || s.includes('phonics')) {
    // English (109) is offered at Level C only; Levels A & B have no English subject.
    return stageCode === 'LEVEL_C' ? 'C109' : null;
  }
  // Indian Knowledge Tradition (Veda 145, Vijnana 146, Yoga 147, Sanskrit 116/148, Vocational
  // Skills 149) shares the IKT project track. Languages such as Hindi (101) or Marathi (111) and
  // other pre-vocational subjects (e.g. Painting 132) are NOT IKT: they get their own track.
  if (
    s.includes('116') ||
    s.includes('145') ||
    s.includes('146') ||
    s.includes('147') ||
    s.includes('148') ||
    s.includes('149') ||
    s.includes('veda') ||
    s.includes('vijnana') ||
    s.includes('yoga') ||
    s.includes('sanskrit') ||
    s.includes('vocational')
  ) {
    return `${prefix}145`;
  }

  return null;
}

/**
 * Returns the ordered list of assigned subject codes for a child at `stageCode`
 * based on Parent A & Parent B selected subjects (and any custom subjects),
 * falling back to all stage core + IKT subjects if none were explicitly narrowed.
 */
export function getAssignedSubjectCodesForStage(
  stageCode: CatalogStageCode,
  parentASubjects: string[] = [],
  parentBSubjects: string[] = [],
  customSubjects: string[] = []
): { assignedCodes: string[]; customSubjectNames: string[] } {
  const defaultOrderByStage: Record<CatalogStageCode, string[]> = {
    LEVEL_A: ['A102', 'A103', 'A104', 'A145'],
    LEVEL_B: ['B102', 'B103', 'B104', 'B145'],
    LEVEL_C: ['C105', 'C103', 'C102', 'C109', 'C104', 'C145'],
    SECONDARY_10: ['NIOS 212', 'NIOS 211', 'NIOS 213', 'NIOS 202', 'NIOS 229'],
  };

  const combinedRaw = [...parentASubjects, ...parentBSubjects, ...customSubjects];
  const matchedCodes: string[] = [];
  const customNames: string[] = [];

  for (const raw of combinedRaw) {
    const clean = raw.trim();
    if (!clean) continue;
    // English is a Level C subject only (no English at Levels A & B).
    if ((stageCode === 'LEVEL_A' || stageCode === 'LEVEL_B') && /english|phonics|\b[ab]109\b/i.test(clean)) continue;
    const code = mapSelectedSubjectToStageCode(stageCode, clean);
    if (code) {
      if (!matchedCodes.includes(code)) {
        matchedCodes.push(code);
      }
    } else {
      // Official subjects without catalog projects (e.g. "Marathi (B111)", "Painting (B132)") get
      // their own weekend track, named without the code.
      const trackName = clean.replace(/\s*\((?:[ABC]\d{3}|NIOS \d{3}|\d{3})\)\s*$/i, '').trim() || clean;
      if (!customNames.some((c) => c.toLowerCase() === trackName.toLowerCase())) customNames.push(trackName);
    }
  }

  // Only when the parents selected nothing do all stage core subjects rotate by default.
  if (matchedCodes.length === 0 && customNames.length === 0) {
    for (const fallbackCode of defaultOrderByStage[stageCode]) matchedCodes.push(fallbackCode);
  }

  return {
    assignedCodes: matchedCodes,
    customSubjectNames: customNames,
  };
}

/** Number of weekend project slots per week (Saturday primary, Sunday primary, Saturday secondary). */
const WEEKEND_PROJECT_SLOTS = 3;

/** Same clamping the timetable engine uses for `targetSyllabusWeeks` (8..52, default = ideal weeks). */
export function resolveTargetSyllabusWeeks(
  stageCode: CatalogStageCode,
  targetSyllabusWeeks: number | undefined,
  customSubjectsCount = 0
): number {
  const ideal = getIdealSyllabusWeeksForStage(stageCode, customSubjectsCount).idealWeeks;
  return Math.max(8, Math.min(52, Math.round(targetSyllabusWeeks || ideal)));
}

/**
 * The lesson (1-based) a subject's weekday study is on in `weekNumber`. Uses the same pacing as
 * `getProgressiveWeekdayTopicForSlot` (first weekday slot of the week): lessons are spread evenly
 * over `targetSyllabusWeeks`; after the target every lesson counts as taught.
 * `fallbackLessonCount` is the highest lesson number among the subject's projects: it is used for
 * subjects without a lesson list (e.g. IKT / vocational) and when projects are numbered by chapter
 * beyond the lesson list (Secondary modules), so pacing scales to the project numbering.
 */
export function getTaughtLessonNumberForWeek(
  subjectCode: string,
  weekNumber: number,
  targetSyllabusWeeks: number,
  fallbackLessonCount = 1
): number {
  const totalLessons = Math.max(
    1,
    NIOS_SUBJECT_SYLLABUS_LESSONS[subjectCode]?.length || 0,
    fallbackLessonCount
  );
  const safeWeek = Math.max(1, Math.round(weekNumber || 1));
  const safeTotalWeeks = Math.max(4, Math.round(targetSyllabusWeeks || 20));
  if (safeWeek > safeTotalWeeks) return totalLessons;
  const idx = Math.floor(((safeWeek - 1) / safeTotalWeeks) * totalLessons);
  return Math.max(0, Math.min(totalLessons - 1, idx)) + 1;
}

const CUSTOM_WEEKLY_THEMES = [
  {
    lessonTitle: 'Module 1: Foundational Concepts & Hands-On Starter Build',
    suffix: 'Foundational Studio & Starter Portfolio Build',
  },
  {
    lessonTitle: 'Module 2: Applied Technique & Real-World Experiment',
    suffix: 'Applied Practical Lab & Field Observation',
  },
  {
    lessonTitle: 'Module 3: Creative Composition & Case Study',
    suffix: 'Creative Maker Project & Guided Showcase',
  },
  {
    lessonTitle: 'Module 4: Synthesis & Mastery Portfolio Review',
    suffix: 'Mastery Project & Monthly Portfolio Demonstration',
  },
];

function buildCustomSubjectProject(
  stageCode: CatalogStageCode,
  customName: string,
  moduleIdx: number,
  weekNumber: number
): NiosSubjectProjectItem {
  const theme = CUSTOM_WEEKLY_THEMES[moduleIdx % CUSTOM_WEEKLY_THEMES.length];
  const moduleNumber = (moduleIdx % CUSTOM_WEEKLY_THEMES.length) + 1;
  return {
    id: `proj-custom-${customName.toLowerCase().replace(/\s+/g, '-')}-w${weekNumber}`,
    stageCode,
    subjectCode: 'CUSTOM',
    subjectName: customName,
    weekNumber: moduleNumber,
    lessonNumber: moduleNumber,
    lessonTitle: `${customName} · ${theme.lessonTitle}`,
    projectTitle: `${customName} (Week ${weekNumber} · Mod ${moduleNumber}): ${theme.suffix}`,
    projectNotes: `Week ${weekNumber} practical project for the custom subject "${customName}".`,
    // Custom subjects have no NIOS study book, so no PDF link.
    pdfUrl: '',
  };
}

/**
 * Selects the weekend projects for `weekNumber` from the child's assigned subjects.
 *
 * Rules:
 *  - Lesson-synced: a subject's project is only offered once its lesson has been reached in the
 *    weekday pacing (`getTaughtLessonNumberForWeek`), and the most recent unlocked project is used,
 *    so weekends reinforce what was studied that week instead of jumping ahead or far behind.
 *  - No repeats: a project is scheduled once; unlocked projects that were skipped are superseded by
 *    the newer lesson's project.
 *  - Fair: the 3 weekend slots go to the subjects that have waited longest for a project. When fewer
 *    than 3 new projects are unlocked, the remaining slots revisit another subject's current project.
 *  - Custom subjects get their own module projects (no NIOS PDF).
 *
 * Weeks 1..weekNumber are replayed deterministically, so the same inputs always give the same plan
 * and no stored history is needed.
 */
export function selectDynamicWeekendProjectsForWeek(params: {
  stageCode: CatalogStageCode;
  weekNumber: number;
  targetSyllabusWeeks?: number;
  parentASubjects?: string[];
  parentBSubjects?: string[];
  customSubjects?: string[];
  catalogOverride?: NiosSubjectProjectItem[];
}): {
  weekNumber: number;
  saturdayPrimary: NiosSubjectProjectItem;
  saturdaySecondary: NiosSubjectProjectItem;
  sundayPrimary: NiosSubjectProjectItem;
  allAssignedProjectsForWeek: NiosSubjectProjectItem[];
} {
  const {
    stageCode,
    parentASubjects = [],
    parentBSubjects = [],
    customSubjects = [],
    catalogOverride,
  } = params;

  const safeWeek = Math.max(1, Math.min(52, Math.round(params.weekNumber || 1)));
  const activeCatalog =
    catalogOverride && catalogOverride.length > 0
      ? catalogOverride
      : NIOS_SUBJECT_PROJECTS_CATALOG;
  const stageItems = withBundledProjects(activeCatalog).filter((item) => item.stageCode === stageCode);

  const { assignedCodes, customSubjectNames } = getAssignedSubjectCodesForStage(
    stageCode,
    parentASubjects,
    parentBSubjects,
    customSubjects
  );
  const targetWeeks = resolveTargetSyllabusWeeks(
    stageCode,
    params.targetSyllabusWeeks,
    customSubjectNames.length
  );

  type SubjectTrack = {
    key: string;
    order: number;
    pool: NiosSubjectProjectItem[]; // sorted by lesson
    customName?: string;
  };
  const tracks: SubjectTrack[] = [
    ...assignedCodes.map((code, order): SubjectTrack => ({
      key: code,
      order,
      pool: stageItems
        .filter((item) => item.subjectCode === code)
        .sort((a, b) => a.lessonNumber - b.lessonNumber || a.weekNumber - b.weekNumber),
    })),
    ...customSubjectNames.map((name, i): SubjectTrack => ({
      key: `CUSTOM:${name}`,
      order: assignedCodes.length + i,
      pool: [],
      customName: name,
    })),
  ].filter((t) => t.customName || t.pool.length > 0);

  const scheduled = new Set<string>(); // project ids already placed on an earlier weekend
  const lastScheduledWeek = new Map<string, number>(); // track key -> week
  const customModulesDone = new Map<string, number>();
  const revisitCount = new Map<string, number>(); // project id -> times re-used as a revisit

  let picks: NiosSubjectProjectItem[] = [];
  let weekCandidates: NiosSubjectProjectItem[] = [];

  for (let week = 1; week <= safeWeek; week++) {
    type Candidate = { track: SubjectTrack; project: NiosSubjectProjectItem; fresh: boolean };
    const candidates: Candidate[] = [];

    for (const track of tracks) {
      if (track.customName) {
        const done = customModulesDone.get(track.key) || 0;
        candidates.push({
          track,
          project: buildCustomSubjectProject(stageCode, track.customName, done, week),
          fresh: true,
        });
        continue;
      }
      const maxLesson = Math.max(...track.pool.map((p) => p.lessonNumber), 1);
      const taught = getTaughtLessonNumberForWeek(track.key, week, targetWeeks, maxLesson);
      const unlocked = track.pool.filter((p) => p.lessonNumber <= taught);
      if (!unlocked.length) continue; // this subject's first project lesson not reached yet
      const latestFresh = [...unlocked].reverse().find((p) => !scheduled.has(p.id));
      if (latestFresh) {
        candidates.push({ track, project: latestFresh, fresh: true });
      } else {
        candidates.push({ track, project: unlocked[unlocked.length - 1], fresh: false });
      }
    }

    const waited = (c: Candidate) => week - (lastScheduledWeek.get(c.track.key) ?? 0);
    const byNeed = (a: Candidate, b: Candidate) => waited(b) - waited(a) || a.track.order - b.track.order;
    // Revisits rotate: least-revisited project first, so one project does not fill every weekend.
    const byRevisit = (a: Candidate, b: Candidate) =>
      (revisitCount.get(a.project.id) || 0) - (revisitCount.get(b.project.id) || 0) || byNeed(a, b);
    const chosen = [
      ...candidates.filter((c) => c.fresh).sort(byNeed),
      ...candidates.filter((c) => !c.fresh).sort(byRevisit),
    ].slice(0, WEEKEND_PROJECT_SLOTS);

    for (const c of chosen) {
      lastScheduledWeek.set(c.track.key, week);
      if (!c.fresh) revisitCount.set(c.project.id, (revisitCount.get(c.project.id) || 0) + 1);
      if (c.track.customName) {
        customModulesDone.set(c.track.key, (customModulesDone.get(c.track.key) || 0) + 1);
        continue;
      }
      // Mark this project and any older unlocked ones it supersedes as done.
      for (const p of c.track.pool) {
        if (p.lessonNumber <= c.project.lessonNumber) scheduled.add(p.id);
      }
    }

    picks = chosen.map((c) => c.project);
    weekCandidates = [
      ...picks,
      ...candidates.filter((c) => !chosen.includes(c)).map((c) => c.project),
    ];
  }

  const fallbackItem = stageItems[0] || NIOS_SUBJECT_PROJECTS_CATALOG[0];
  const saturdayPrimary = picks[0] || fallbackItem;
  const sundayPrimary = picks[1] || picks[0] || fallbackItem;
  const saturdaySecondary = picks[2] || picks[0] || fallbackItem;

  return {
    weekNumber: safeWeek,
    saturdayPrimary,
    saturdaySecondary,
    sundayPrimary,
    allAssignedProjectsForWeek: weekCandidates.length ? weekCandidates : [fallbackItem],
  };
}

// ============================================================================
// MULTI-WEEK FULL SYLLABUS PACING & IDEAL WEEKS PER LEVEL
// ============================================================================

export interface NiosSyllabusPacingRow {
  stageCode: CatalogStageCode;
  stageLabel: string;
  formalEquivalent: string;
  totalLessonsSummary: string;
  subjectBreakdown: string;
  totalLessonsCount: number;
  idealRecommendedWeeks: number;
  fastTrackWeeks: number;
  relaxedRangeLabel: string;
  relaxedDefaultWeeks: number;
}

export const NIOS_SYLLABUS_PACING_TABLE: Record<
  CatalogStageCode,
  NiosSyllabusPacingRow
> = {
  LEVEL_A: {
    stageCode: 'LEVEL_A',
    stageLabel: 'OBE Level A (Class 3 Equivalent)',
    formalEquivalent: 'Class III Equivalent · Min Age 7 yrs (450 hrs · Min 4 Subjects)',
    totalLessonsSummary: '33 Lessons',
    subjectBreakdown:
      'A102 EVS: 12 · A103 Maths: 7 · A104 Computer: 6 · A116/A145–A149 Languages, IKT & Pre-Vocational: 8',
    totalLessonsCount: 33,
    idealRecommendedWeeks: 16,
    fastTrackWeeks: 12,
    relaxedRangeLabel: '20 – 24 Weeks',
    relaxedDefaultWeeks: 22,
  },
  LEVEL_B: {
    stageCode: 'LEVEL_B',
    stageLabel: 'OBE Level B (Class 5 Equivalent)',
    formalEquivalent: 'Class V Equivalent · Min Age 9 yrs (450 hrs · Min 4 Subjects)',
    totalLessonsSummary: '39 Lessons',
    subjectBreakdown:
      'B102 EVS: 15 · B103 Maths: 7 · B104 Computer: 7 · B116/B145–B149 Languages, IKT & Pre-Vocational: 10',
    totalLessonsCount: 39,
    idealRecommendedWeeks: 20,
    fastTrackWeeks: 14,
    relaxedRangeLabel: '24 – 30 Weeks',
    relaxedDefaultWeeks: 26,
  },
  LEVEL_C: {
    stageCode: 'LEVEL_C',
    stageLabel: 'OBE Level C (Class 8 Equivalent)',
    formalEquivalent: 'Class VIII Equivalent · Min Age 12 yrs (550 hrs · Min 5 Subjects)',
    totalLessonsSummary: '105 Lessons',
    subjectBreakdown:
      'C105 Science: 21 · C103 Maths: 20 · C102 Social Science: 20 · C109 English: 25 · C104 Computer: 9 · C116/C145–C149 Languages, IKT & Pre-Vocational: 10',
    totalLessonsCount: 105,
    idealRecommendedWeeks: 24,
    fastTrackWeeks: 16,
    relaxedRangeLabel: '28 – 36 Weeks',
    relaxedDefaultWeeks: 30,
  },
  SECONDARY_10: {
    stageCode: 'SECONDARY_10',
    stageLabel: 'Secondary Class 10 (202–229)',
    formalEquivalent: 'Class IX–X Board Track (Ages 14–16)',
    totalLessonsSummary: '~110 Lessons + TMAs & Lab Manuals',
    subjectBreakdown:
      '22–28 lessons per subject across 5 core/elective subjects + 20% Internal TMA & Practical Record Books',
    totalLessonsCount: 110,
    idealRecommendedWeeks: 32,
    fastTrackWeeks: 20,
    relaxedRangeLabel: '36 – 40 Weeks',
    relaxedDefaultWeeks: 38,
  },
};

/**
 * Returns the Ideal / Recommended weeks to complete the full NIOS syllabus for a given stage
 * (adding +2 weeks per custom subject added by the parent).
 */
export function getIdealSyllabusWeeksForStage(
  stageCode: CatalogStageCode,
  customSubjectsCount = 0
): {
  idealWeeks: number;
  fastTrackWeeks: number;
  relaxedWeeks: number;
  relaxedRangeLabel: string;
  totalLessonsCount: number;
  totalLessonsSummary: string;
  subjectBreakdown: string;
  stageLabel: string;
} {
  const row =
    NIOS_SYLLABUS_PACING_TABLE[stageCode] || NIOS_SYLLABUS_PACING_TABLE.LEVEL_B;
  const extraWeeks = Math.max(0, customSubjectsCount) * 2;
  return {
    idealWeeks: row.idealRecommendedWeeks + extraWeeks,
    fastTrackWeeks: row.fastTrackWeeks + Math.ceil(extraWeeks / 2),
    relaxedWeeks: row.relaxedDefaultWeeks + extraWeeks,
    relaxedRangeLabel: row.relaxedRangeLabel,
    totalLessonsCount: row.totalLessonsCount + Math.max(0, customSubjectsCount) * 8,
    totalLessonsSummary: row.totalLessonsSummary,
    subjectBreakdown: row.subjectBreakdown,
    stageLabel: row.stageLabel,
  };
}

/**
 * Complete Chapter-by-Chapter Sequential Lesson Bank per Subject Code
 * Extracted from the NIOS OBE Self-Learning Material (SLM) PDFs & Secondary Modules
 * so that across Weeks 1..N, every weekday slot progresses sequentially through the entire syllabus.
 */
export const NIOS_SUBJECT_SYLLABUS_LESSONS: Record<string, string[]> = {
  // Real lessons from the NIOS SLM books (generated, see niosSlmBookCatalog.ts)
  ...SLM_BOOK_LESSONS,
  // Marathi (no NIOS book): Balbharati second-language books, every class of the level in order.
  ...MARATHI_LESSONS,
  // LEVEL A
  'A145/A146': [
    'Vijnana A146 · Lesson 1: Panchamahabhuta — Earth, Water, Fire, Air & Sky in Daily Life',
    'Sanskrit A116 · Lesson 2: Sanskrit Greetings (Namaste, Suprabhatam) & Self-Introduction',
    'Veda A145 · Lesson 3: Respect for Parents, Teachers & Elders (Matri Devo Bhava)',
    'Vijnana A146 · Lesson 4: Healing Home Herbs — Tulsi, Neem, Amla, Ginger & Turmeric',
    'Sanskrit A116 · Lesson 5: Chitra-Kosh — Sanskrit Names of Animals, Birds, Fruits & Flowers',
    'Veda A145 · Lesson 6: Vedic Stories of Truthfulness, Sharing & Gratitude to Nature',
    'Vijnana A146 · Lesson 7: Traditional Clay Pots, Natural Colours & Eco-Friendly Living',
    'Sanskrit A116 · Lesson 8: Counting 1–20 in Sanskrit & Melodious Shloka Recitation',
  ],
  'A147/A149': [
    'Yoga A147 · Lesson 1: Sukshma Vyayama (Joint Warm-ups) & Deep Balloon Breathing',
    'Vocational A149 · Lesson 2: Paper Folding (Origami Boats, Birds, Caps) & Tearing Collage',
    'Yoga A147 · Lesson 3: Nature Asanas — Vrikshasana (Tree) & Tadasana (Mountain Pose)',
    'Vocational A149 · Lesson 4: Natural Clay Modelling of Fruits, Vegetables & Beads',
    'Yoga A147 · Lesson 5: Bhujangasana (Cobra), Shashankasana (Rabbit) & Relaxation',
    'Vocational A149 · Lesson 6: Leaf & Vegetable Block Printing with Natural Colours',
    'Yoga A147 · Lesson 7: Bhramari (Humming Bee Breath) & Mindful Listening',
    'Vocational A149 · Lesson 8: Kitchen Gardening — Sowing Seeds, Watering & Tidying',
  ],

  // LEVEL B
  'B145/B146': [
    'Vijnana B146 · Lesson 1: Indian Sky Observation — Uttarayana, Dakshinayana, Ritus & Nakshatras',
    'Sanskrit B116 · Lesson 2: Three Genders (Linga), Three Numbers (Vachana) & Vibhakti Intro',
    'Veda B145 · Lesson 3: Bhumi Sukta (Atharvaveda) — Reverence for Mother Earth & Ecology',
    'Vijnana B146 · Lesson 4: Traditional Water Architecture — Stepwells (Baolis), Johads, Tankas & Eri',
    'Sanskrit B116 · Lesson 5: Present Tense Verbs (Lat Lakara) & Everyday Sanskrit Dialogues',
    'Veda B145 · Lesson 6: Upanishadic Stories of Inquiry — Svetaketu, Nachiketa & Satyakama',
    'Vijnana B146 · Lesson 7: Ayurveda Dinacharya (Daily Regimen), Ritucharya & Kitchen Remedies',
    'Sanskrit B116 · Lesson 8: Panchatantra Fables in Simple Sanskrit & Niti Subhashitani',
    'Vijnana B146 · Lesson 9: Ancient Indian Weights, Measures & Natural Dyes/Textiles',
    'Veda B145 · Lesson 10: Sangacchadhvam — Harmony, Cooperative Living & Seva Ethics',
  ],
  'B147/B149': [
    'Yoga B147 · Lesson 1: 12-Step Surya Namaskar (Sun Salutation) with Breath Synchronization',
    'Vocational B149 · Lesson 2: Handloom Basics — Cardboard Frame Loom Warp & Weft Weaving',
    'Yoga B147 · Lesson 3: Standing & Balancing Asanas — Trikonasana, Virabhadrasana & Garudasana',
    'Vocational B149 · Lesson 4: Basic Hand Sewing — Threading, Running Stitch, Hemming & Buttons',
    'Yoga B147 · Lesson 5: Sitting & Prone Asanas — Vajrasana, Paschimottanasana, Dhanurasana',
    'Vocational B149 · Lesson 6: Nutritious No-Fire Cooking — Sprouted Bhel, Fruit Salad & Buttermilk',
    'Yoga B147 · Lesson 7: Pranayama — Anulom-Vilom (Alternate Nostril) & Sheetali Breathwork',
    'Vocational B149 · Lesson 8: Home Composting, Seed-Ball Making & Potted Herb Propagation',
    'Yoga B147 · Lesson 9: Trataka (Eye Focus) & Guided Concentration for Study Readiness',
    'Vocational B149 · Lesson 10: Paper-Mache Craft, Upcycled Organisers & Household First-Aid Kit',
  ],

  // LEVEL C
  'C145/C146': [
    'Vijnana C146 · Lesson 1: Baudhayana Sulbasutras & Aryabhata’s Place-Value, Pi (π) and Sine Tables',
    'Sanskrit C116 · Lesson 2: Vibhakti Karaka Usage & 5 Lakaras (Present, Past, Future, Imperative, Potential)',
    'Veda C145 · Lesson 3: Architecture of Vedic Literature — Four Vedas, Brahmanas, Aranyakas & Upanishads',
    'Vijnana C146 · Lesson 4: Brahmagupta’s Zero/Algebra & Bhaskaracharya’s Lilavati Mathematical Riddles',
    'Sanskrit C116 · Lesson 5: Vowel & Consonant Sandhi Rules (Swara & Vyanjana Sandhi) with Examples',
    'Veda C145 · Lesson 6: The Six Vedangas — Phonetics, Grammar, Etymology, Prosody, Astronomy & Ritual',
    'Vijnana C146 · Lesson 7: Ancient Indian Metallurgy — Wootz Steel, Zawar Zinc Distillation & Delhi Iron Pillar',
    'Sanskrit C116 · Lesson 8: Samasa (Compound Words) & Selections from Hitopadesha and Bhagavad Gita',
    'Vijnana C146 · Lesson 9: Ayurveda (Charaka Samhita), Sushruta’s Surgical Instruments & Vrikshayurveda',
    'Veda C145 · Lesson 10: Taittiriya Upanishad Shikshavalli Convocation Ethics & Vasudhaiva Kutumbakam',
  ],
  'C147/C149': [
    'Yoga C147 · Lesson 1: Patanjali’s Ashtanga Yoga (Yama, Niyama, Asana, Pranayama, Pratyahara, Dharana, Dhyana, Samadhi)',
    'Vocational C149 · Lesson 2: Garment Technology (C106) — Body Measurements, Pattern Drafting & Seam Stitches',
    'Yoga C147 · Lesson 3: Standing & Inverted Asanas — Sarvangasana, Halasana, Matsyasana & Chakrasana',
    'Vocational C149 · Lesson 4: Basic Electrical & Electronics — Series/Parallel LED Circuits & Soldering Safety',
    'Yoga C147 · Lesson 5: Pranayama Mastery — Nadi Shodhana, Kapalabhati, Bhastrika & Bhramari',
    'Vocational C149 · Lesson 6: Renewable Energy Maker Lab — Solar Lamp Assembly & Household Energy Audit',
    'Yoga C147 · Lesson 7: Bandhas, Mudras & Guided Dhyana Meditation for Exam Focus',
    'Vocational C149 · Lesson 8: Food Preservation, Pickling, Baking Basics & Nutritional Labelling',
    'Yoga C147 · Lesson 9: Yogic Management of Adolescent Posture, Eye Strain & Sleep Hygiene',
    'Vocational C149 · Lesson 10: Micro-Enterprise Financial Literacy — Costing, Budgeting, Simple Bookkeeping & UPI Safety',
  ],

  // SECONDARY CLASS 10
  'NIOS 211': [
    'NIOS 211 Maths · Module 1 (Number Systems): Rational/Irrational Numbers, Surds & Exponents',
    'NIOS 211 Maths · Module 2 (Algebra I): Polynomials, Remainder/Factor Theorems & Factorisation',
    'NIOS 211 Maths · Module 2 (Algebra II): Linear Equations in Two Variables & Graphical Solutions',
    'NIOS 211 Maths · Module 2 (Algebra III): Quadratic Equations — Factorisation, Formula & Nature of Roots',
    'NIOS 211 Maths · Module 2 (Algebra IV): Arithmetic Progressions (nth Term & Sum of n Terms)',
    'NIOS 211 Maths · Module 3 (Commercial Maths): Instalment Buying, Compound Interest & Financial Tax',
    'NIOS 211 Maths · Module 4 (Geometry I): Lines, Angles, Congruence & Similarity of Triangles (Thales Theorem)',
    'NIOS 211 Maths · Module 4 (Geometry II): Quadrilaterals, Parallelograms & Mid-Point Theorem',
    'NIOS 211 Maths · Module 4 (Geometry III): Circles — Chords, Arcs, Cyclic Quadrilaterals & Tangent Secant Theorems',
    'NIOS 211 Maths · Module 4 (Geometry IV): Geometric Constructions (Tangents & Similar Triangles) + Coordinate Geometry',
    'NIOS 211 Maths · Module 5 (Mensuration): Area of Sectors/Segments + Surface Area & Volume of Cone, Sphere, Frustum',
    'NIOS 211 Maths · Module 6 (Trigonometry): Trigonometric Ratios, Identities & Heights and Distances',
    'NIOS 211 Maths · Module 7 (Statistics & Probability): Mean/Median/Mode of Grouped Data, Ogives & Probability',
    'NIOS 211 Maths · Final Board Prep: 20% TMA Submission Audit & Full 3-Hour Past-Paper Simulation',
  ],
  'NIOS 212': [
    'NIOS 212 Science · Module 1: Measurement in Science & Technology — Units, Precision & Error',
    'NIOS 212 Science · Module 2 (Matter I): Atomic Structure, Bohr Model, Isotopes & Periodic Table Trends',
    'NIOS 212 Science · Module 2 (Matter II): Chemical Bonding (Ionic/Covalent), Chemical Equations & Stoichiometry',
    'NIOS 212 Science · Module 2 (Matter III): Acids, Bases, Salts, pH Scale, Metals, Non-Metals & Metallurgy',
    'NIOS 212 Science · Module 2 (Matter IV): Carbon & Its Compounds — Hydrocarbons, Functional Groups & Soaps',
    'NIOS 212 Science · Module 3 (Motion & Force): Kinematics, Newton’s Laws of Motion, Momentum & Gravitation',
    'NIOS 212 Science · Module 4 (Energy I): Work, Kinetic/Potential Energy, Power & Thermal Physics',
    'NIOS 212 Science · Module 4 (Energy II): Light — Spherical Mirrors, Refraction, Lenses & Human Eye Defects',
    'NIOS 212 Science · Module 4 (Energy III): Electricity (Ohm’s Law, Resistor Networks, Power) & Electromagnetism',
    'NIOS 212 Science · Module 5 (The Living World I): Cell Division, Tissues & Plant/Animal Classification',
    'NIOS 212 Science · Module 5 (The Living World II): Nutrition, Respiration, Circulation & Excretion in Humans',
    'NIOS 212 Science · Module 5 (The Living World III): Nervous/Endocrine Coordination, Reproduction & Mendel Genetics',
    'NIOS 212 Science · Module 6 & 7: Natural Resources, Ecosystem Energy Flow, Biotechnology & Health Hygiene',
    'NIOS 212 Science · Final Board Prep: Practical Record Manual (15 Experiments), TMA & Timed Board Paper',
  ],
  'NIOS 202': [
    'NIOS 202 English · Unit 1–3: Narrative & Biographical Prose — Reading for Global & Local Comprehension',
    'NIOS 202 English · Unit 4–6: Poetry Analysis — Imagery, Tone, Central Idea & Poetic Devices',
    'NIOS 202 English · Unit 7–9: Advanced Grammar — Tenses, Modals, Passive Voice & Reported Speech',
    'NIOS 202 English · Unit 10–12: Clauses (Noun, Adjective, Adverb), Synthesis & Sentence Transformation',
    'NIOS 202 English · Unit 13–15: Unseen Reading Passages, Note-Making & Summary/Precis Writing',
    'NIOS 202 English · Unit 16–18: Official & Business Correspondence — Letters of Complaint, Inquiry & Editor',
    'NIOS 202 English · Unit 19–21: Report Writing, Notices, Memos, Press Releases & Article Composition',
    'NIOS 202 English · Final Board Prep: 20% TMA Portfolio & Full Section A–D Timed Examination Practice',
  ],
  'NIOS 213': [
    'NIOS 213 Social Science · Module 1 (History I): Ancient & Medieval World Civilizations to Renaissance',
    'NIOS 213 Social Science · Module 1 (History II): Industrial Revolution, Colonialism & World Wars I–II',
    'NIOS 213 Social Science · Module 1 (History III): 1857 Revolt, Social Reform Movements & Gandhian Era to 1947',
    'NIOS 213 Social Science · Module 2 (Geography I): India’s Physiography, Drainage Systems & Monsoon Climate',
    'NIOS 213 Social Science · Module 2 (Geography II): Biodiversity, Soil, Water, Mineral & Energy Resources',
    'NIOS 213 Social Science · Module 2 (Geography III): Agriculture, Manufacturing Industries, Transport & Population',
    'NIOS 213 Social Science · Module 3 (Civics I): Constitutional Values, Fundamental Rights/Duties & Federalism',
    'NIOS 213 Social Science · Module 3 (Civics II): Parliament, President/PM, Supreme Court, Elections & Local Bodies',
    'NIOS 213 Social Science · Module 4: Contemporary Challenges — National Integration, Social Justice & Foreign Policy',
    'NIOS 213 Social Science · Final Board Prep: India Map-Marking Drills, 20% TMA & Timed Past Paper',
  ],
  'NIOS 229': [
    'NIOS 229 Data Entry · Lesson 1–2: Basics of Computer Architecture, Input/Output & Operating Systems',
    'NIOS 229 Data Entry · Lesson 3–4: Word Processing — Document Creation, Formatting & Page Setup',
    'NIOS 229 Data Entry · Lesson 5: Mail Merge — Main Document, Data Source & Merged Labels/Letters',
    'NIOS 229 Data Entry · Lesson 6–7: Spreadsheets — Workbook Navigation, Cell Referencing & Formatting',
    'NIOS 229 Data Entry · Lesson 8: Formulas, Functions (SUM, AVERAGE, IF, COUNT) & Data Charts',
    'NIOS 229 Data Entry · Lesson 9: Creating Slide Presentations, Templates, Animations & Slide Shows',
    'NIOS 229 Data Entry · Final Board Prep: 60-Mark Practical Exam Simulation & 40-Mark Theory Review',
  ],
  'NIOS 215/223': [
    'NIOS 214/215 Economics & Business: Wants, Goods/Services, Production Factors & Micro/Macro Basics',
    'NIOS 223 Indian Culture & Heritage: Indus-Vedic Continuity, Classical Literature & Philosophical Systems',
    'NIOS 214/215 Economics: Demand, Supply, Market Forms, Money, Banking (RBI) & Consumer Rights',
    'NIOS 223 Indian Culture: Indian Architecture, Sculpture, Painting, Classical Music & Dance Traditions',
    'NIOS 214/215 Economics: Indian Economy — Agriculture, Industry, Service Sector & Budget/Taxation',
    'NIOS 223 Indian Culture: Science & Scientists of Ancient/Modern India + Social Structure',
  ],
  'NIOS 225': [
    'NIOS 225 Painting & Wellness · Unit 1: Elements of Visual Art — Line, Shape, Colour Theory & Perspective',
    'NIOS 225 Painting & Wellness · Unit 2: History of Indian Art — Ajanta, Miniature Schools & Folk Traditions',
    'NIOS 225 Painting & Wellness · Unit 3: Object Drawing, Still Life Shading & Nature Study Portfolio',
    'NIOS 225 Painting & Wellness · Unit 4: Human Figure Proportions, Composition & Poster Design + Pranayama',
  ],
};

/**
 * Given a subject blueprint's `obeCode` (or custom subject name), the active `weekNumber` (1..N),
 * the parent's `targetSyllabusWeeks` (N), and the weekday index `dayIdx` (0=Mon .. 4=Fri),
 * computes the exact progressive lesson title from `NIOS_SUBJECT_SYLLABUS_LESSONS` so that:
 *   1. Every week (`Week 1` to `Week N`) advances through the syllabus lessons sequentially.
 *   2. Within a week, different days (`Mon`..`Fri`) cover distinct sequential sub-focuses or consecutive lessons.
 *   3. By `weekNumber === targetSyllabusWeeks`, 100% of the subject's lessons have been covered.
 */
export function getProgressiveWeekdayTopicForSlot(params: {
  obeCode?: string;
  fallbackSubjectName: string;
  weekNumber: number;
  targetSyllabusWeeks: number;
  dayIndex: number; // 0..4 (Mon..Fri)
  slotOrderInWeek: number; // 0, 1, 2... how many times this subject has appeared so far this week
  /**
   * Weekly topics for subjects with no NIOS lesson list (languages other than English at C,
   * pre-vocational and custom subjects). When given, they are used instead of generic
   * "Lesson N/M" modules.
   */
  fallbackTopics?: string[];
}): {
  topicTitle: string;
  lessonIndex: number;
  totalLessonsInSubject: number;
  pdfUrl?: string;
  phaseBadge: string;
} {
  const {
    obeCode,
    fallbackSubjectName,
    weekNumber,
    targetSyllabusWeeks,
    dayIndex,
    slotOrderInWeek,
    fallbackTopics,
  } = params;

  const safeWeek = Math.max(1, Math.round(weekNumber || 1));
  const safeTotalWeeks = Math.max(4, Math.round(targetSyllabusWeeks || 20));

  const subFocusLabels = [
    'Concept Introduction & Guided Examples',
    'Core Worked Problems & Text Reading',
    'Applied Practice & Activity Exercises',
    'Terminal Exercise & Self-Check Questions',
    'Weekly Chapter Synthesis & Revision',
  ];
  const focusSuffix = subFocusLabels[(dayIndex + slotOrderInWeek) % subFocusLabels.length];

  const normalizedObeCode =
    obeCode === 'C-ENG'
      ? 'C109'
      : obeCode === 'A148'
      ? 'A116'
      : obeCode === 'B148'
      ? 'B116'
      : obeCode === 'C148'
      ? 'C116'
      : obeCode;

  const lookupKey =
    normalizedObeCode && NIOS_SUBJECT_SYLLABUS_LESSONS[normalizedObeCode]
      ? normalizedObeCode
      : normalizedObeCode && normalizedObeCode.includes('145')
      ? Object.keys(NIOS_SUBJECT_SYLLABUS_LESSONS).find((k) =>
          k.startsWith(normalizedObeCode.slice(0, 4))
        )
      : undefined;

  const lessonList = lookupKey ? NIOS_SUBJECT_SYLLABUS_LESSONS[lookupKey] : undefined;

  // Determine PDF URL for this subject code if available
  const cleanPdfKey =
    normalizedObeCode && NIOS_SUBJECT_PDF_URLS[normalizedObeCode]
      ? normalizedObeCode
      : normalizedObeCode?.includes('/')
      ? normalizedObeCode.split('/')[0]
      : undefined;
  const pdfUrl = cleanPdfKey ? NIOS_SUBJECT_PDF_URLS[cleanPdfKey] : undefined;

  if ((!lessonList || lessonList.length === 0) && fallbackTopics && fallbackTopics.length > 0) {
    // Subject-specific weekly topics (rotating through the week), tagged with the week of the plan.
    const topicTitle = fallbackTopics[(dayIndex + slotOrderInWeek) % fallbackTopics.length];
    const isFinalRevision = safeWeek >= safeTotalWeeks;
    return {
      topicTitle,
      lessonIndex: Math.min(safeWeek, safeTotalWeeks),
      totalLessonsInSubject: safeTotalWeeks,
      pdfUrl,
      phaseBadge: isFinalRevision ? 'Final Revision & Assessment' : `Week ${safeWeek} of ${safeTotalWeeks}`,
    };
  }

  if (!lessonList || lessonList.length === 0) {
    // Custom subject or generic fallback: generate progressive Module 1..N across the target weeks
    const totalCustomModules = Math.max(8, Math.min(20, Math.round(safeTotalWeeks * 0.75)));
    const progressRatio = (safeWeek - 1 + slotOrderInWeek * 0.35) / Math.max(1, safeTotalWeeks);
    const modIdx = Math.min(
      totalCustomModules - 1,
      Math.floor(progressRatio * totalCustomModules)
    );
    const isFinalRevision = safeWeek >= safeTotalWeeks;
    const cleanName = fallbackSubjectName.replace(/\s*\(Week\s*\d+.*\)$/i, '').trim();
    const topicTitle = isFinalRevision
      ? `${cleanName} · Final Syllabus Revision & Mastery Portfolio (${focusSuffix})`
      : `${cleanName} · Lesson ${modIdx + 1}/${totalCustomModules}: ${focusSuffix}`;
    return {
      topicTitle,
      lessonIndex: modIdx + 1,
      totalLessonsInSubject: totalCustomModules,
      pdfUrl,
      phaseBadge: isFinalRevision
        ? 'Final Revision & Assessment'
        : `Lesson ${modIdx + 1} of ${totalCustomModules}`,
    };
  }

  const totalLessons = lessonList.length;

  // Map (weekNumber, slotOrderInWeek) smoothly across [0 .. totalLessons - 1]
  // so Week 1 starts at Lesson 1 and Week `safeTotalWeeks` reaches the final lesson + revision
  const effectiveStep =
    ((safeWeek - 1) + Math.min(0.85, slotOrderInWeek * 0.3)) /
    Math.max(1, safeTotalWeeks);

  if (safeWeek > safeTotalWeeks) {
    // Beyond target weeks: cycle through targeted past-paper & mastery revision
    const revIdx = (safeWeek - safeTotalWeeks - 1 + dayIndex + slotOrderInWeek) % totalLessons;
    const baseLesson = lessonList[revIdx];
    return {
      topicTitle: `[Mastery Revision] ${baseLesson} — Past-Paper & TMA Drill`,
      lessonIndex: totalLessons,
      totalLessonsInSubject: totalLessons,
      pdfUrl,
      phaseBadge: 'Post-Syllabus Mastery Revision',
    };
  }

  const rawIndex = Math.floor(effectiveStep * totalLessons);
  const clampedIdx = Math.max(0, Math.min(totalLessons - 1, rawIndex));
  const baseLesson = lessonList[clampedIdx];

  // Fast pacing (about a lesson a week or more): the week's sessions step through that week's
  // lessons in order — lessons floor((w-1)·L/W) … floor(w·L/W)-1 — so none is skipped; extra
  // sessions revisit them with a sub-focus. Slower pacing keeps one lesson with sub-focuses.
  const lessonsPerWeekRate = totalLessons / safeTotalWeeks;
  let chosenIdx = clampedIdx;
  let needsSubFocus = slotOrderInWeek > 0;
  if (lessonsPerWeekRate >= 0.85) {
    const weekStart = Math.min(totalLessons - 1, Math.floor(((safeWeek - 1) / safeTotalWeeks) * totalLessons));
    const weekEnd = Math.max(weekStart, Math.min(totalLessons, Math.floor((safeWeek / safeTotalWeeks) * totalLessons)) - 1);
    const lessonsThisWeek = weekEnd - weekStart + 1;
    chosenIdx = weekStart + (slotOrderInWeek % lessonsThisWeek);
    needsSubFocus = slotOrderInWeek >= lessonsThisWeek;
  }

  const selectedLessonStr = lessonList[chosenIdx];
  const topicTitle = needsSubFocus
    ? `${selectedLessonStr} — ${focusSuffix}`
    : selectedLessonStr;

  // Lessons from several books (Marathi): open the lesson's own book at its page.
  const lessonPdf = lookupKey ? MARATHI_LESSON_LINKS[lookupKey]?.[chosenIdx]?.pdfUrl : undefined;
  return {
    topicTitle,
    lessonIndex: chosenIdx + 1,
    totalLessonsInSubject: totalLessons,
    pdfUrl: lessonPdf || pdfUrl,
    phaseBadge: `Lesson ${chosenIdx + 1} of ${totalLessons}`,
  };
}

