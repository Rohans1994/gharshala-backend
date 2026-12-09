/**
 * NIOS SLM (Self-Learning Material) lesson & activity extractor.
 *
 * Reads the official NIOS PDF for a subject and extracts, per lesson, what is actually in the book:
 *   - lesson number + title (from the book's Contents page)
 *   - printed page and PDF page range (so "Open PDF at page N" links are correct)
 *   - "We will learn in this lesson" objectives
 *   - numbered section headings (e.g. "1.1 What is a Family?")
 *   - the book's own activities ("Let's do and learn", "Let's do", "Activity", "Project", ...)
 *
 * It does NOT invent projects. Output is a review artifact for a human (or a later drafting step):
 *   seed/nios-slm/<CODE>.extracted.json  — structured data
 *   seed/nios-slm/<CODE>.review.md       — human-readable review sheet
 *
 * Usage:  npm run extract:nios-slm -- A102 [A103 ...]     (or `-- all`)
 * PDFs are cached in .cache/nios-slm/ (git-ignored).
 *
 * Scanned books (no text layer) are reported as `needsOcr: true` and skipped.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { NIOS_SUBJECT_PDF_URLS } from '../src/data/niosSubjectProjectsCatalog';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.cache', 'nios-slm');
const OUT_DIR = path.join(ROOT, 'seed', 'nios-slm');

/** Subjects whose NIOS material is a single SLM book PDF (Secondary uses per-lesson PDFs). */
const SLM_BOOK_CODES = [
  'A102', 'A103', 'A104',
  'B102', 'B103', 'B104',
  'C102', 'C103', 'C104', 'C105', 'C109',
];

export interface ExtractedActivity {
  kind: string; // marker as printed, e.g. "Let's do and learn"
  text: string;
  pdfPage: number;
  printedPage: number | null;
}

export interface ExtractedLesson {
  lessonNumber: number;
  title: string;
  titleVerifiedOnPage: boolean;
  printedStartPage: number | null;
  pdfStartPage: number;
  pdfEndPage: number;
  objectives: string[];
  sections: string[];
  officialActivities: ExtractedActivity[];
  exerciseQuestionCount: number;
}

export interface ExtractedBook {
  subjectCode: string;
  sourcePdfUrl: string;
  extractedAt: string;
  pdfPageCount: number;
  coverText: string;
  edition: 'adult' | 'child' | 'unknown';
  /** Where the text came from: the PDF's own text layer, or macOS Vision OCR (scripts/ocrPdf.swift). */
  textSource: 'pdf-text' | 'ocr';
  needsOcr: boolean;
  tocPdfPage: number | null;
  nonLessonEntries: { label: string; printedPage: number }[];
  lessons: ExtractedLesson[];
  warnings: string[];
}

// --------------------------------------------------------------------------------------------
// PDF helpers
// --------------------------------------------------------------------------------------------

async function downloadPdf(code: string, url: string): Promise<string> {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, `${code}.pdf`);
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return file;
  console.log(`  downloading ${url}`);
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 GharShala-SLM-Extractor' } });
  if (!res.ok) throw new Error(`Download failed for ${code}: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.subarray(0, 4).toString() !== '%PDF') throw new Error(`${code}: response is not a PDF`);
  fs.writeFileSync(file, buf);
  return file;
}

/** Returns one array of text lines per PDF page (index 0 = page 1). */
export async function readPdfLines(file: string): Promise<string[][]> {
  const task = pdfjs.getDocument({
    data: new Uint8Array(fs.readFileSync(file)),
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages: string[][] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      if (!('str' in item)) continue;
      text += item.str + (item.hasEOL ? '\n' : '');
    }
    pages.push(
      text
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .filter((l) => l.length > 0)
    );
    page.cleanup();
  }
  await task.destroy();
  return pages;
}

/** Reads OCR output written by scripts/ocrPdf.swift ("=== PAGE n ===" blocks) into page lines. */
export function readOcrPages(file: string, pageCount: number): string[][] {
  const pages: string[][] = Array.from({ length: pageCount }, () => []);
  const parts = fs.readFileSync(file, 'utf8').split(/^=== PAGE (\d+) ===$/m);
  for (let i = 1; i < parts.length; i += 2) {
    const n = Number(parts[i]);
    if (n >= 1 && n <= pageCount) {
      pages[n - 1] = parts[i + 1]
        .split('\n')
        .map((l) => l.replace(/\s+/g, ' ').trim())
        .filter(Boolean);
    }
  }
  return pages;
}

// --------------------------------------------------------------------------------------------
// Parsing
// --------------------------------------------------------------------------------------------

// NIOS books use Symbol-font bullets that land in the Unicode private-use area (e.g. U+F0B7).
const BULLET = /^[•●▪■◦\-–\uF000-\uF0FF]\s*/;
const PRIVATE_USE_GLYPHS = /[\uF000-\uF0FF]/g;
const NON_LESSON_TOC =
  /((?:Assessment|Assement|Asessment) (?:Sheet|Paper)\s*-?\s*\d*|(?:Sample|Model) Question Paper(?: and Marking Scheme)?|Exam(?:in|m)ation Paper Blueprint|Answer Key|Oral Test|Student[’']?s Assignment\s*\d*|Curriculum|Question Paper Design)(?:\s+(\d{1,3})(?![\d.)]))?/gi;
const ACTIVITY_MARKER =
  /^((?:Come,?\s+)?[Ll]et[’'`]?s do and (?:learn|observe)|(?:Come,?\s+)?[Ll]et[’'`]?s do|Activity(?:\s*[\d.]+)?|Project(?: Work)?|Do it yourself|Things to do|Practical(?: Work| Activity)?)\b\s*[:\-–]?\s*(.*)$/i;
const ACTIVITY_STOP =
  /^(ANSWERS?\b|Answers\b|Exercise\b|Terminal (?:Exercise|Questions)|Fig(?:ure)?\.?\s*\d|\d{1,2}\.\d{1,2}(?:\.\d{1,2})?(?:\s+[A-Z].*)?$|Let[’'`]?s see\b|Let[’'`]?s Revise|Let[’'`]?s revise|We will learn|Intext Questions?|Assessment (?:Sheet|Paper))/i;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** Lower-case letters/digits only, so "AREAAND" matches "Area and" and wrapped titles match. */
const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Finds the PDF page (1-based) where a lesson starts, at or after `minPdfPage`.
 * Preference: (1) the page mapped from the printed page number, if the title is on it; (2) a page
 * that opens with the lesson number and then the title (not a running header), unless it is far from
 * the printed-page match; (3) the printed-page match; (4) a page with the title near the top;
 * (5) the estimate. Among matches of a tier, the one nearest the estimate wins.
 */
function locateLessonStart(
  pages: string[][],
  lessonNumber: number,
  title: string,
  estimatePdfPage: number,
  exactPrintedPdfPage: number | undefined,
  minPdfPage: number
): { pdfPage: number; verified: boolean } {
  const words = norm(title).split(' ').filter(Boolean);
  const key = compact(words.slice(0, Math.min(3, words.length)).join(' '));
  // After a lesson-number line a short prefix is enough ("Trees And Flowers" vs "Tree and Flowers").
  const openingKey = compact(words.slice(0, 2).join(' ')).slice(0, 4);
  const nearest = (cands: number[]) =>
    cands.sort((a, b) => Math.abs(a - estimatePdfPage) - Math.abs(b - estimatePdfPage))[0];
  const opening: number[] = [];
  const titled: number[] = [];
  if (openingKey.length >= 3) {
    for (let p = Math.max(1, minPdfPage); p <= pages.length; p++) {
      const lines = pages[p - 1] || [];
      const numIdx = lines.slice(0, 3).findIndex((l) => l === String(lessonNumber));
      if (numIdx >= 0 && compact(lines.slice(numIdx + 1, numIdx + 5).join(' ')).startsWith(openingKey)) opening.push(p);
      else if (key.length >= 4 && compact(lines.slice(0, 12).join(' ')).includes(key)) titled.push(p);
    }
  }
  const exact =
    exactPrintedPdfPage !== undefined && exactPrintedPdfPage >= minPdfPage ? exactPrintedPdfPage : undefined;
  const exactHasTitle =
    exact !== undefined && key.length >= 4 &&
    compact((pages[exact - 1] || []).slice(0, 12).join(' ')).includes(key);
  if (exact !== undefined && exactHasTitle) return { pdfPage: exact, verified: true };
  const bestOpening = opening.length ? nearest(opening) : undefined;
  // A lesson opening far from a known printed page is usually an answer key or a recap page.
  if (bestOpening !== undefined && (exact === undefined || Math.abs(bestOpening - exact) <= 10)) {
    return { pdfPage: bestOpening, verified: true };
  }
  if (exact !== undefined) return { pdfPage: exact, verified: false };
  if (titled.length) return { pdfPage: nearest(titled), verified: true };
  return { pdfPage: Math.max(estimatePdfPage, minPdfPage), verified: false };
}

/**
 * Page number printed on a page: a number on the first line, a running header that carries it
 * ("165Mathematics 165", "Mathematics166166") in the first lines, or — `useLastLine`, for books
 * that print it at the foot (OCR text) — the last line.
 */
function printedNumberOf(lines: string[], useLastLine = false): number | null {
  if (useLastLine) {
    const lastLine = (lines[lines.length - 1] || '').replace(/^[•·\-–\s]+/, '');
    return lines.length > 3 && /^\d{1,3}$/.test(lastLine) ? Number(lastLine) : null;
  }
  if (lines[0] && /^\d{1,3}$/.test(lines[0])) return Number(lines[0]);
  for (const l of lines.slice(0, 3)) {
    const m = l.match(/^(\d{1,3})\s*[A-Za-z][A-Za-z ]*?\s*(\d{1,3})$/) || l.match(/^[A-Za-z][A-Za-z ]*?(\d{1,3})(\d{1,3})$/);
    if (m && m[1] === m[2]) return Number(m[1]);
  }
  return null;
}

function findTocPage(pages: string[][]): number {
  for (let i = 0; i < Math.min(pages.length, 25); i++) {
    if (pages[i].some((l) => /^(Contents|CONTENTS|Title of Lesson|S\.?\s?No\.? Lesson Name|Sl\.? No\.? Title of Lesson)/.test(l))) {
      return i;
    }
  }
  return -1;
}

type TocLesson = { lessonNumber: number; title: string; printedPage: number | null };

/**
 * Parses a Contents table (possibly spanning pages). Entries are found by their lesson numbers in
 * sequence ("1.", "2.", "3." ...) so a missing page number (common in OCR) does not shift titles.
 */
function parseToc(pageLines: string[]): {
  lessons: TocLesson[];
  nonLesson: { label: string; printedPage: number }[];
} {
  let flat = pageLines.join(' ').replace(/\s+/g, ' ');
  const nonLesson: { label: string; printedPage: number }[] = [];
  flat = flat.replace(NON_LESSON_TOC, (_m, label: string, pg: string | undefined) => {
    // Some books list assessment sheets without a page number; those are not page boundaries.
    if (pg) nonLesson.push({ label: label.trim(), printedPage: Number(pg) });
    return ' | ';
  });
  flat = flat.replace(/^.*?(Title of Lesson|Lesson Name)\s*(Page No\.?)?/i, '');
  const starts: { n: number; at: number; textAt: number }[] = [];
  let from = 0;
  for (let n = 1; n <= 60; n++) {
    const m = new RegExp(`(?:^|[\\s|])${n}\\s*[.)]\\s+(?=\\S)`).exec(flat.slice(from));
    if (!m) break;
    const at = from + m.index;
    starts.push({ n, at, textAt: at + m[0].length });
    from = at + m[0].length;
  }
  const lessons: TocLesson[] = [];
  starts.forEach((st, i) => {
    const seg = flat.slice(st.textAt, i + 1 < starts.length ? starts[i + 1].at : undefined);
    const clean = seg
      .split('|')[0]
      .replace(/\s*(Contents|CONTENTS)\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
    const pm = clean.match(/^(.*?)\s+(\d{1,3})$/);
    const title = (pm ? pm[1] : clean).trim();
    if (title.length < 3 || /^(Page|No)\b/i.test(title)) return;
    lessons.push({ lessonNumber: st.n, title, printedPage: pm ? Number(pm[2]) : null });
  });
  return { lessons, nonLesson };
}

function joinWrapped(lines: string[]): string {
  return lines.join(' ').replace(PRIVATE_USE_GLYPHS, '•').replace(/\s+/g, ' ').trim();
}

function extractObjectives(lessonLines: string[]): string[] {
  const start = lessonLines.findIndex((l) => /We will learn in this lesson|you will learn|In this lesson|After studying this lesson/i.test(l));
  if (start < 0) return [];
  const out: string[] = [];
  for (let i = start + 1; i < Math.min(lessonLines.length, start + 25); i++) {
    const l = lessonLines[i];
    if (BULLET.test(l)) out.push(l.replace(BULLET, '').replace(PRIVATE_USE_GLYPHS, '').trim());
    else if (out.length && l.length < 70 && !/[.:]$/.test(out[out.length - 1]) && !/^\d+\.\d+\s/.test(l)) {
      out[out.length - 1] += ` ${l}`; // wrapped bullet
    } else if (out.length) break;
  }
  return out;
}

/**
 * The section prefix a lesson actually uses. Usually the lesson number, but some books number
 * internally differently from their Contents page (B103 lesson 5 uses "6.1", "6.2", ...).
 */
function dominantSectionPrefix(lessonLines: string[], lessonNumber: number): number {
  const counts = new Map<number, number>();
  for (const l of lessonLines) {
    const m = l.match(/^(\d{1,2})\.\d{1,2}\s+[A-Z(“"']/);
    if (m) counts.set(Number(m[1]), (counts.get(Number(m[1])) || 0) + 1);
  }
  let best = lessonNumber;
  let bestCount = counts.get(lessonNumber) || 0;
  for (const [prefix, count] of counts) if (count > bestCount) [best, bestCount] = [prefix, count];
  return best;
}

/** OCR often puts a section number on its own line ("5.1") and the heading on the next. */
function mergeSplitSectionNumbers(lines: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\d{1,2}\.\d{1,2}$/.test(lines[i]) && i + 1 < lines.length && /^[A-Z(“"']/.test(lines[i + 1])) {
      out.push(`${lines[i]} ${lines[i + 1]}`);
      i++;
    } else out.push(lines[i]);
  }
  return out;
}

function extractSections(lessonLines: string[], lessonNumber: number): string[] {
  const re = new RegExp(`^${lessonNumber}\\.(\\d{1,2})\\s+([A-Z(“"'].{2,90})$`);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lessonLines) {
    const m = l.match(re);
    if (!m || /^\(?[ivx]+\)/i.test(m[2]) || m[2].length > 90) continue;
    const key = `${lessonNumber}.${m[1]}`;
    if (seen.has(key)) continue; // later repeats are usually the Answers section
    seen.add(key);
    out.push(`${key} ${m[2].replace(PRIVATE_USE_GLYPHS, '').replace(/\s+/g, ' ').trim()}`);
  }
  return out;
}

function extractActivities(
  pages: string[][],
  fromPdf: number,
  toPdf: number,
  lessonNumber: number
): ExtractedActivity[] {
  const out: ExtractedActivity[] = [];
  const headingRe = new RegExp(`^${lessonNumber}\\.\\d{1,2}\\s+[A-Z]`);
  for (let p = fromPdf; p <= toPdf; p++) {
    const lines = pages[p - 1] || [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(ACTIVITY_MARKER);
      if (!m) continue;
      // "Activity" / "Project" inside a sentence are ignored; only marker lines count.
      if (m[2] && m[2].length > 0 && /^(activity|project)/i.test(m[1]) && m[2].length > 60) continue;
      const body: string[] = m[2] ? [m[2]] : [];
      let pp = p;
      let j = i + 1;
      while (body.join(' ').length < 1500) {
        let cur = (pages[pp - 1] || [])[j];
        if (cur === undefined) {
          pp += 1;
          if (pp > toPdf) break;
          j = 0;
          continue;
        }
        if (/^[•·\s]*\d{1,3}$/.test(cur)) { j++; continue; } // printed page number (top or foot)
        if (ACTIVITY_STOP.test(cur) || headingRe.test(cur) || ACTIVITY_MARKER.test(cur)) break;
        body.push(cur);
        j++;
      }
      const text = joinWrapped(body);
      if (text.length < 15) continue;
      out.push({ kind: m[1], text, pdfPage: p, printedPage: printedNumberOf(pages[p - 1]) });
    }
  }
  return out;
}

function countExerciseQuestions(lessonLines: string[]): number {
  const start = lessonLines.findIndex((l) => /^(Terminal )?Exercise\b/i.test(l));
  if (start < 0) return 0;
  let count = 0;
  for (let i = start + 1; i < lessonLines.length; i++) {
    if (ACTIVITY_STOP.test(lessonLines[i]) || ACTIVITY_MARKER.test(lessonLines[i])) break;
    if (/^\d{1,2}\.\s+\S/.test(lessonLines[i])) count++;
  }
  return count;
}

export function extractBookFromPages(
  code: string,
  url: string,
  pages: string[][],
  textSource: ExtractedBook['textSource'] = 'pdf-text'
): ExtractedBook {
  const warnings: string[] = [];
  const coverText = (pages[0] || []).join(' ').slice(0, 300);
  const edition: ExtractedBook['edition'] = /\(Adult\)/i.test(pages.slice(0, 3).flat().join(' '))
    ? 'adult'
    : /class|कक्षा/i.test(coverText)
      ? 'child'
      : 'unknown';
  // Scanned books have (almost) no text layer: require text on at least 30% of pages.
  const pagesWithText = pages.filter((p) => p.join('').replace(/\s/g, '').length >= 40).length;
  const needsOcr = pagesWithText < pages.length * 0.3;

  const book: ExtractedBook = {
    subjectCode: code,
    sourcePdfUrl: url,
    extractedAt: new Date().toISOString(),
    pdfPageCount: pages.length,
    coverText,
    edition,
    textSource,
    needsOcr,
    tocPdfPage: null,
    nonLessonEntries: [],
    lessons: [],
    warnings,
  };
  if (needsOcr) {
    warnings.push('Scanned PDF with no usable text layer — OCR required before extraction.');
    return book;
  }

  const tocIdx = findTocPage(pages);
  if (tocIdx < 0) {
    warnings.push('Contents page not found.');
    return book;
  }
  book.tocPdfPage = tocIdx + 1;
  // The Contents table can continue on the next page(s).
  const tocLines = [...pages[tocIdx]];
  let tocEndIdx = tocIdx;
  for (let p = tocIdx + 1; p < Math.min(pages.length, tocIdx + 3); p++) {
    // OCR may put a title and its page number on separate lines, so count entries in joined text.
    const entryLike = (pages[p].join(' ').match(/(?:^|\s)\d{1,2}\s*[.)]\s+[A-Za-z][^.]{2,}?\s\d{1,3}(?=\s|$)/g) || []).length;
    if (entryLike < 2) break;
    tocLines.push(...pages[p]);
    tocEndIdx = p;
  }
  const { lessons: toc, nonLesson } = parseToc(tocLines);
  book.nonLessonEntries = nonLesson;
  if (!toc.length) {
    warnings.push('Contents page found but no lessons parsed.');
    return book;
  }

  // Printed page -> PDF page, from the page numbers printed at the top of each page.
  // Printed page numbers: keep only numbers that increase plausibly (printed pages cannot advance
  // faster than PDF pages), so stray numbers (lesson numbers, answers) are ignored. Books print the
  // number at the top or the foot of the page; use whichever gives the longer consistent sequence.
  const buildPrintedMap = (useLastLine: boolean) => {
    const map = new Map<number, number>();
    let lastN = -1;
    let lastPdf = -1;
    pages.forEach((lines, idx) => {
      const n = printedNumberOf(lines, useLastLine);
      const pdf = idx + 1;
      if (n === null || idx <= tocEndIdx || map.has(n)) return;
      if (lastN >= 0 && (n <= lastN || n - lastN > pdf - lastPdf + 1)) return;
      map.set(n, pdf);
      lastN = n;
      lastPdf = pdf;
    });
    return map;
  };
  const topMap = buildPrintedMap(false);
  const footMap = buildPrintedMap(true);
  const printedToPdf = footMap.size > topMap.size ? footMap : topMap;
  const offsets = [...printedToPdf].map(([n, pdf]) => pdf - n);
  offsets.sort((a, b) => a - b);
  const medianOffset = offsets.length ? offsets[Math.floor(offsets.length / 2)] : 0;
  const toPdf = (printed: number) => printedToPdf.get(printed) ?? printed + medianOffset;
  if (!offsets.length) warnings.push('No printed page numbers detected; PDF pages are estimates.');

  // 1. Locate each lesson's real start page (title on the page), in increasing page order.
  const starts: { pdfStart: number; verified: boolean }[] = [];
  let minPage = tocEndIdx + 2;
  for (const entry of toc) {
    const estimate = entry.printedPage !== null ? toPdf(entry.printedPage) : minPage;
    const { pdfPage: pdfStart, verified } = locateLessonStart(
      pages,
      entry.lessonNumber,
      entry.title,
      Math.max(estimate, minPage),
      entry.printedPage !== null ? printedToPdf.get(entry.printedPage) : undefined,
      minPage
    );
    if (!verified) {
      warnings.push(`Lesson ${entry.lessonNumber}: title not found on its start page (PDF page ${pdfStart}); check manually.`);
    }
    starts.push({ pdfStart, verified });
    minPage = pdfStart + 1;
  }

  // 2. A lesson ends before the next lesson or the next non-lesson section (assessment, sample paper).
  const nonLessonPdfStarts = nonLesson.map((n) => toPdf(n.printedPage));
  toc.forEach((entry, i) => {
    const { pdfStart, verified } = starts[i];
    const nextLesson = starts[i + 1]?.pdfStart ?? pages.length + 1;
    const nextNonLesson = nonLessonPdfStarts.filter((p) => p > pdfStart && p < nextLesson);
    const pdfEnd = Math.max(pdfStart, Math.min(nextLesson, ...nextNonLesson) - 1);
    const lessonLines = mergeSplitSectionNumbers(pages.slice(pdfStart - 1, pdfEnd).flat());
    const sectionPrefix = dominantSectionPrefix(lessonLines, entry.lessonNumber);

    book.lessons.push({
      lessonNumber: entry.lessonNumber,
      title: entry.title,
      titleVerifiedOnPage: verified,
      printedStartPage: entry.printedPage,
      pdfStartPage: pdfStart,
      pdfEndPage: pdfEnd,
      objectives: extractObjectives(lessonLines),
      sections: extractSections(lessonLines, sectionPrefix),
      officialActivities: extractActivities(pages, pdfStart, pdfEnd, sectionPrefix),
      exerciseQuestionCount: countExerciseQuestions(lessonLines),
    });
  });
  return book;
}

function toReviewMarkdown(book: ExtractedBook): string {
  const withActivity = book.lessons.filter((l) => l.officialActivities.length).length;
  const lines = [
    `# ${book.subjectCode} — NIOS SLM extraction review`,
    '',
    `- Source: ${book.sourcePdfUrl}`,
    `- Edition: **${book.edition}** · text: ${book.textSource} · ${book.pdfPageCount} PDF pages · Contents on PDF page ${book.tocPdfPage ?? '—'}`,
    `- Lessons: ${book.lessons.length} · with an official activity: ${withActivity}`,
    `- Extracted: ${book.extractedAt}`,
    '',
  ];
  if (book.warnings.length) lines.push('**Warnings**', '', ...book.warnings.map((w) => `- ${w}`), '');
  for (const l of book.lessons) {
    lines.push(
      `## Lesson ${l.lessonNumber}: ${l.title}`,
      '',
      `PDF pages ${l.pdfStartPage}–${l.pdfEndPage} (printed p. ${l.printedStartPage ?? '?'})${l.titleVerifiedOnPage ? '' : ' · ⚠ title not verified'} · ${l.exerciseQuestionCount} exercise questions`,
      ''
    );
    if (l.objectives.length) lines.push('**We will learn**', '', ...l.objectives.map((o) => `- ${o}`), '');
    if (l.sections.length) lines.push('**Sections**', '', ...l.sections.map((s) => `- ${s}`), '');
    lines.push('**Official activities in the book**', '');
    if (l.officialActivities.length) {
      for (const a of l.officialActivities) lines.push(`- _${a.kind}_ (PDF p. ${a.pdfPage}): ${a.text}`);
    } else {
      lines.push('- none — a project must be derived from the lesson content');
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const codes = args.includes('all') || !args.length ? SLM_BOOK_CODES : args;
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const code of codes) {
    const url = NIOS_SUBJECT_PDF_URLS[code];
    if (!url || !url.endsWith('.pdf')) {
      console.warn(`[${code}] no SLM book PDF configured — skipped`);
      continue;
    }
    console.log(`[${code}] ${url}`);
    const file = await downloadPdf(code, url);
    let pages = await readPdfLines(file);
    let book = extractBookFromPages(code, url, pages);
    const ocrFile = path.join(CACHE_DIR, `${code}.ocr.txt`);
    if (book.needsOcr && fs.existsSync(ocrFile)) {
      pages = readOcrPages(ocrFile, pages.length);
      book = extractBookFromPages(code, url, pages, 'ocr');
    } else if (book.needsOcr) {
      book.warnings.push(`Run: swift scripts/ocrPdf.swift ${path.relative(ROOT, file)} ${path.relative(ROOT, ocrFile)}`);
    }
    fs.writeFileSync(path.join(OUT_DIR, `${code}.extracted.json`), JSON.stringify(book, null, 2) + '\n');
    fs.writeFileSync(path.join(OUT_DIR, `${code}.review.md`), toReviewMarkdown(book));
    const acts = book.lessons.reduce((n, l) => n + l.officialActivities.length, 0);
    console.log(
      `  edition=${book.edition} lessons=${book.lessons.length} activities=${acts}` +
        (book.needsOcr ? ' NEEDS OCR' : '') +
        (book.warnings.length ? ` warnings=${book.warnings.length}` : '')
    );
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
