/**
 * Builds the published NIOS SLM book catalog from the approved project drafts.
 *
 * Inputs (seed/nios-slm/):   <CODE>.extracted.json  — real lessons from the NIOS book (extractNiosSlm.ts)
 *                            <CODE>.projects.draft.json — one reviewed weekend project per lesson
 * Output (generated, do not edit by hand):
 *   gharshala-ui/src/data/niosSlmBookCatalog.ts
 *   gharshala-backend/src/data/niosSlmBookCatalog.ts
 *
 * Lesson-only books (the Hindi language books A101 / B101 / C101, extracted with
 * scripts/extractNiosHindiSlm.ts) publish their real lessons without weekend projects.
 *
 * Usage: npm run build:nios-catalog   (then `npm run seed:nios-projects` to publish to Supabase)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED_DIR = path.join(ROOT, 'seed', 'nios-slm');
const OUTPUTS = [
  path.join(ROOT, 'src', 'data', 'niosSlmBookCatalog.ts'),
  path.join(ROOT, '..', 'gharshala-ui', 'src', 'data', 'niosSlmBookCatalog.ts'),
];

/** Subject codes published from NIOS SLM books, with the short label used in lesson/project titles. */
const BOOKS: { code: string; short: string }[] = [
  { code: 'A102', short: 'EVS' },
  { code: 'A103', short: 'Maths' },
  { code: 'A104', short: 'Computer' },
  { code: 'B102', short: 'EVS' },
  { code: 'B103', short: 'Maths' },
  { code: 'B104', short: 'Computer' },
  { code: 'C102', short: 'Social Science' },
  { code: 'C103', short: 'Maths' },
  { code: 'C104', short: 'Computer' },
  { code: 'C105', short: 'Science' },
  { code: 'C109', short: 'English' },
];

/** Books published with their real lessons only (no reviewed weekend projects yet). */
const LESSON_ONLY_BOOKS: { code: string; short: string; stageCode: string }[] = [
  { code: 'A101', short: 'Hindi', stageCode: 'LEVEL_A' },
  { code: 'B101', short: 'Hindi', stageCode: 'LEVEL_B' },
  { code: 'C101', short: 'Hindi', stageCode: 'LEVEL_C' },
];

interface DraftProject {
  lessonNumber: number;
  lessonTitle: string;
  source: 'official' | 'derived';
  sourcePdfPage: number;
  bookActivity: string | null;
  basedOn: string[];
  projectTitle: string;
  childInstructions: string[];
  materials: string[];
  durationMinutes: number;
  parentRole: string;
  adaptationNote: string | null;
}

interface DraftFile {
  subjectCode: string;
  subjectName: string;
  stageCode: string;
  status: string;
  sourcePdfUrl: string;
  projects: DraftProject[];
}

/** Book titles printed in capitals ("PERIMETER, AREAAND VOLUME") read better in title case. */
function cleanTitle(title: string): string {
  let t = title.replace(/AREAAND/g, 'AREA AND').replace(/\s+/g, ' ').trim();
  if (t === t.toUpperCase() && /[A-Z]{3}/.test(t)) {
    t = t
      .toLowerCase()
      .replace(/\b(and|of|the|in|on|for)\b|\b\w/g, (w, small) => (small ? w : w.toUpperCase()));
    t = t.charAt(0).toUpperCase() + t.slice(1);
  }
  return t;
}

const truncate = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

function projectNotes(p: DraftProject): string {
  const lines = [
    `Steps: ${p.childInstructions.map((s, i) => `${i + 1}. ${s}`).join(' ')}`,
    `Materials: ${p.materials.join(', ')}`,
    `Parent: ${p.parentRole}`,
    p.source === 'official' && p.bookActivity
      ? `From the NIOS book (PDF p. ${p.sourcePdfPage}): ${truncate(p.bookActivity, 400)}`
      : `Built from the lesson: ${p.basedOn.join('; ')}`,
  ];
  if (p.adaptationNote) lines.push(`Adapted for children: ${p.adaptationNote}`);
  return lines.join('\n');
}

function main() {
  const lessons: Record<string, string[]> = {};
  const projects: Record<string, unknown>[] = [];
  const counts: Record<string, Record<string, number>> = {};

  for (const { code, short } of BOOKS) {
    const draft = JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${code}.projects.draft.json`), 'utf8')) as DraftFile;
    const extracted = JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${code}.extracted.json`), 'utf8')) as {
      lessons: { lessonNumber: number }[];
    };
    if (draft.subjectCode !== code) throw new Error(`${code}: draft subjectCode is ${draft.subjectCode}`);
    const expected = extracted.lessons.map((l) => l.lessonNumber).join(',');
    const got = draft.projects.map((p) => p.lessonNumber).join(',');
    if (expected !== got) throw new Error(`${code}: draft lessons ${got} do not match the book (${expected})`);

    lessons[code] = draft.projects.map((p) => `${short} ${code} · Lesson ${p.lessonNumber}: ${cleanTitle(p.lessonTitle)}`);
    for (const p of draft.projects) {
      projects.push({
        id: `proj-${code}-l${p.lessonNumber}`,
        stageCode: draft.stageCode,
        subjectCode: code,
        subjectName: draft.subjectName,
        weekNumber: p.lessonNumber,
        lessonNumber: p.lessonNumber,
        lessonTitle: `Lesson ${p.lessonNumber}: ${cleanTitle(p.lessonTitle)}`,
        projectTitle: `${short} (${code} · Lesson ${p.lessonNumber}): ${p.projectTitle}`,
        projectNotes: projectNotes(p),
        pdfUrl: draft.sourcePdfUrl,
        pageAnchor: p.sourcePdfPage,
      });
    }
    (counts[draft.stageCode] ??= {})[code] = draft.projects.length;
  }

  for (const { code, short, stageCode } of LESSON_ONLY_BOOKS) {
    const extracted = JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${code}.extracted.json`), 'utf8')) as {
      lessons: { lessonNumber: number; title: string }[];
    };
    const expected = extracted.lessons.map((l) => l.lessonNumber).join(',');
    const sequential = extracted.lessons.map((_, i) => i + 1).join(',');
    if (expected !== sequential) throw new Error(`${code}: lessons are not numbered 1..n (${expected})`);
    lessons[code] = extracted.lessons.map((l) => `${short} ${code} · Lesson ${l.lessonNumber}: ${cleanTitle(l.title)}`);
    (counts[stageCode] ??= {})[code] = extracted.lessons.length;
  }

  const header = `/**
 * GENERATED by gharshala-backend/scripts/buildNiosSlmCatalog.ts — do not edit by hand.
 * Source: gharshala-backend/seed/nios-slm/<CODE>.projects.draft.json (reviewed) + <CODE>.extracted.json.
 *
 * Real lessons of the NIOS OBE Self-Learning Material books and one weekend project per lesson.
 */
import type { NiosSubjectProjectItem } from './niosSubjectProjectsCatalog';
`;
  const body = `
/** Subject codes whose lessons and projects come from the NIOS SLM books. */
export const SLM_BOOK_SUBJECT_CODES: readonly string[] = ${JSON.stringify([...BOOKS, ...LESSON_ONLY_BOOKS].map((b) => b.code))};

/** Lesson count per subject, by stage. */
export const SLM_BOOK_LESSON_COUNTS: Record<string, Record<string, number>> = ${JSON.stringify(counts, null, 2)};

/** Real lesson list per subject, in book order. */
export const SLM_BOOK_LESSONS: Record<string, string[]> = ${JSON.stringify(lessons, null, 2)};

/** One weekend project per real lesson. */
export const SLM_BOOK_PROJECTS: NiosSubjectProjectItem[] = ${JSON.stringify(projects, null, 2)};
`;
  for (const out of OUTPUTS) {
    fs.writeFileSync(out, header + body);
    console.log(`wrote ${path.relative(path.join(ROOT, '..'), out)}`);
  }
  console.log(
    `${projects.length} projects, ${Object.values(lessons).flat().length} lessons from ${BOOKS.length + LESSON_ONLY_BOOKS.length} books`
  );
}

main();
