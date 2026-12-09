/**
 * NIOS OBE Hindi (A101 / B101 / C101) SLM lesson extractor.
 *
 * The Hindi language books are published only in Hindi (there is no English-medium edition of a
 * language course). Their PDFs either use the legacy Kruti Dev font encoding (A101, B101) or are
 * scanned (C101), so the text is read from macOS Vision OCR with Hindi recognition:
 *
 *   swift scripts/ocrPdf.swift .cache/nios-slm/B101.pdf .cache/nios-slm/B101.ocr.txt 1 100000 "hi-IN,en-US"
 *
 * Output (same shape as extractNiosSlm.ts, so the catalog build and lesson-text extraction work):
 *   seed/nios-slm/<CODE>.extracted.json   seed/nios-slm/<CODE>.review.md
 *
 * Layouts:
 *   - "heading" (A101, B101): each lesson starts on a page headed "पाठ N" followed by the title.
 *   - "toc"     (C101): the contents page lists every lesson with its printed page range; PDF page =
 *               printed page + offset. The lesson's first page repeats the title.
 *
 * Usage: npm run extract:nios-hindi -- [A101 B101 C101]   (default: all three)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NIOS_SUBJECT_PDF_URLS } from '../src/data/niosSubjectProjectsCatalog';
import { readOcrPages, type ExtractedBook, type ExtractedLesson } from './extractNiosSlm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.cache', 'nios-slm');
const OUT_DIR = path.join(ROOT, 'seed', 'nios-slm');

const BOOKS: Record<string, { layout: 'heading' } | { layout: 'toc'; tocPages: number[]; pageOffset: number }> = {
  A101: { layout: 'heading' },
  B101: { layout: 'heading' },
  C101: { layout: 'toc', tocPages: [7, 8], pageOffset: 8 },
};

const OBJECTIVE_MARKERS = [/इस पाठ से हम सीखेंगे/, /इस पाठ को पढ़ने के बाद आप/, /^उद्देश्य$/];
const BULLET = /^[•●▪◦\-–]+\s*/;

const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Bullet lines after the objectives marker ("इस पाठ से हम सीखेंगे" / "उद्देश्य"). */
function extractObjectives(lines: string[]): string[] {
  const start = lines.findIndex((l) => OBJECTIVE_MARKERS.some((m) => m.test(l)));
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start + 1; i < lines.length && out.length < 12; i++) {
    const l = lines[i];
    if (OBJECTIVE_MARKERS.some((m) => m.test(l))) continue;
    if (BULLET.test(l)) {
      out.push(clean(l.replace(BULLET, '')));
    } else if (out.length > 0) {
      // A wrapped bullet continues on the next line; anything heading-like ends the list.
      if (/[।;,]$/.test(out[out.length - 1]) || l.length < 3 || /^\d/.test(l)) break;
      if (/^(करके सीखिए|पाठ|\d+\.\d+)/.test(l)) break;
      out[out.length - 1] = clean(`${out[out.length - 1]} ${l}`);
    }
  }
  return out.filter((o) => o.length > 2);
}

/** Section headings: grammar boxes ("आइए, यह भी जानें" + its topic) and numbered "N.M Heading" lines. */
function extractSections(lines: string[], lessonNumber: number): string[] {
  const out: string[] = [];
  const push = (s: string) => {
    const c = clean(s);
    if (c && c.length <= 90 && !out.includes(c)) out.push(c);
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^आइए,?\s*यह भी जानें/.test(l) && lines[i + 1]) push(lines[i + 1]);
    const numbered = l.match(new RegExp(`^${lessonNumber}\\.(\\d{1,2})\\s+(.{2,80})$`));
    if (numbered && !/[।?]$/.test(numbered[2])) push(`${lessonNumber}.${numbered[1]} ${numbered[2]}`);
  }
  return out.slice(0, 15);
}

/** Numbered exercise questions after "अभ्यास" / "पाठगत प्रश्न" / "बोध-प्रश्न". */
function countExerciseQuestions(lines: string[]): number {
  let inExercise = false;
  let count = 0;
  for (const l of lines) {
    if (/^(अभ्यास|पाठगत प्रश्न|बोध-प्रश्न|पाठांत प्रश्न)/.test(l)) inExercise = true;
    if (/^उत्तरमाला/.test(l)) inExercise = false;
    if (inExercise && /^\d{1,2}\.\s/.test(l)) count++;
  }
  return count;
}

function lessonsFromHeadings(pages: string[][]): { lessonNumber: number; title: string; start: number }[] {
  const found: { lessonNumber: number; title: string; start: number }[] = [];
  pages.forEach((lines, idx) => {
    for (let i = 0; i < Math.min(3, lines.length); i++) {
      const m = lines[i].match(/^पाठ\s*(\d{1,2})$/);
      if (m && lines[i + 1]) {
        const n = Number(m[1]);
        if (n === found.length + 1) found.push({ lessonNumber: n, title: clean(lines[i + 1]), start: idx + 1 });
        return;
      }
    }
  });
  return found;
}

function lessonsFromToc(pages: string[][], tocPages: number[], offset: number): { lessonNumber: number; title: string; start: number; end: number }[] {
  const toc = tocPages.flatMap((p) => pages[p - 1] || []);
  const out: { lessonNumber: number; title: string; start: number; end: number }[] = [];
  for (let i = 0; i < toc.length; i++) {
    const m = toc[i].match(/^(\d{1,2})\.$/);
    if (!m) continue;
    const range = toc.slice(i + 1, i + 9).find((w) => /^\d+-\d+$/.test(w));
    if (!range) continue;
    const [a, b] = range.split('-').map(Number);
    const start = a + offset;
    const first = pages[start - 1] || [];
    // The first page repeats the title, sometimes split by the lesson number: "title | N | title".
    const title = first[1] === String(Number(m[1])) && first[2] ? first[2] : first[0] || toc[i + 1];
    out.push({ lessonNumber: Number(m[1]), title: clean(title), start, end: b + offset });
  }
  return out;
}

function extractHindiBook(code: string, url: string, pages: string[][]): ExtractedBook {
  const conf = BOOKS[code];
  const warnings: string[] = [];
  const coverText = clean((pages[0] || []).slice(0, 6).join(' '));
  const edition = pages.slice(0, 8).some((l) => l.join(' ').includes('प्रौढ़')) ? 'adult' : 'unknown';

  const starts =
    conf.layout === 'heading'
      ? lessonsFromHeadings(pages).map((s, i, all) => ({ ...s, end: (all[i + 1]?.start ?? pages.length + 1) - 1 }))
      : lessonsFromToc(pages, conf.tocPages, conf.pageOffset);

  const lessons: ExtractedLesson[] = starts.map((s) => {
    const lines = pages.slice(s.start - 1, s.end).flat();
    const objectives = extractObjectives(lines);
    if (objectives.length === 0) warnings.push(`Lesson ${s.lessonNumber}: no objectives found`);
    return {
      lessonNumber: s.lessonNumber,
      title: s.title,
      titleVerifiedOnPage: (pages[s.start - 1] || []).slice(0, 4).some((l) => clean(l) === s.title),
      printedStartPage: null,
      pdfStartPage: s.start,
      pdfEndPage: s.end,
      objectives,
      sections: extractSections(lines, s.lessonNumber),
      officialActivities: [],
      exerciseQuestionCount: countExerciseQuestions(lines),
    };
  });
  if (lessons.length === 0) warnings.push('No lessons found');

  return {
    subjectCode: code,
    sourcePdfUrl: url,
    extractedAt: new Date().toISOString(),
    pdfPageCount: pages.length,
    coverText,
    edition,
    textSource: 'ocr',
    needsOcr: false,
    tocPdfPage: conf.layout === 'toc' ? conf.tocPages[0] : null,
    nonLessonEntries: [],
    lessons,
    warnings,
  };
}

function toReviewMarkdown(book: ExtractedBook): string {
  const lines = [
    `# ${book.subjectCode} — NIOS Hindi SLM extraction (review)`,
    '',
    `Source: ${book.sourcePdfUrl}  `,
    `Text: macOS Vision OCR (hi-IN) · edition: ${book.edition} · ${book.lessons.length} lessons · ${book.pdfPageCount} PDF pages`,
    '',
  ];
  if (book.warnings.length) lines.push('**Warnings**', ...book.warnings.map((w) => `- ${w}`), '');
  for (const l of book.lessons) {
    lines.push(`## पाठ ${l.lessonNumber}: ${l.title}`, '', `PDF pages ${l.pdfStartPage}–${l.pdfEndPage} · ${l.exerciseQuestionCount} exercise questions`, '');
    if (l.objectives.length) lines.push('**इस पाठ से हम सीखेंगे**', ...l.objectives.map((o) => `- ${o}`), '');
    if (l.sections.length) lines.push('**Sections**', ...l.sections.map((o) => `- ${o}`), '');
  }
  return lines.join('\n') + '\n';
}

function main() {
  const args = process.argv.slice(2);
  const codes = args.length ? args : Object.keys(BOOKS);
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const code of codes) {
    if (!BOOKS[code]) throw new Error(`${code}: not a configured Hindi book`);
    const url = NIOS_SUBJECT_PDF_URLS[code];
    const ocrFile = path.join(CACHE_DIR, `${code}.ocr.txt`);
    if (!fs.existsSync(ocrFile)) {
      console.warn(`[${code}] missing ${path.relative(ROOT, ocrFile)} — run: swift scripts/ocrPdf.swift .cache/nios-slm/${code}.pdf .cache/nios-slm/${code}.ocr.txt 1 100000 "hi-IN,en-US"`);
      continue;
    }
    const pageCount = Math.max(...[...fs.readFileSync(ocrFile, 'utf8').matchAll(/^=== PAGE (\d+) ===$/gm)].map((m) => Number(m[1])));
    const book = extractHindiBook(code, url, readOcrPages(ocrFile, pageCount));
    fs.writeFileSync(path.join(OUT_DIR, `${code}.extracted.json`), JSON.stringify(book, null, 2) + '\n');
    fs.writeFileSync(path.join(OUT_DIR, `${code}.review.md`), toReviewMarkdown(book));
    const objCount = book.lessons.filter((l) => l.objectives.length).length;
    console.log(`[${code}] lessons=${book.lessons.length} withObjectives=${objCount} edition=${book.edition} warnings=${book.warnings.length}`);
  }
}

main();
