/**
 * Extracts the text of every lesson of the NIOS SLM books, for lesson tests that match what the
 * child actually studied. Uses the page ranges in seed/nios-slm/<CODE>.extracted.json and the
 * same text source the lessons were extracted from (the PDF text layer, or the OCR cache).
 *
 * Cleaning: drops page numbers and running headers (lines repeated on many pages) and stops at
 * answer keys (उत्तरमाला / Answers), so generated tests cannot simply copy the book's answers.
 *
 * Output: seed/nios-slm/<CODE>.lesson-text.json  (then `npm run build:nios-lesson-content`)
 * Usage:  npm run extract:nios-lesson-text -- [CODE ...]   (default: every extracted book)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readOcrPages, readPdfLines, type ExtractedBook } from './extractNiosSlm';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.cache', 'nios-slm');
const SEED_DIR = path.join(ROOT, 'seed', 'nios-slm');

/** Characters kept per lesson (enough for the whole text of most lessons). */
const MAX_CHARS = 14000;

export interface LessonTextFile {
  subjectCode: string;
  language: 'hi' | 'en';
  textSource: 'pdf-text' | 'ocr';
  sourcePdfUrl: string;
  lessons: {
    lessonNumber: number;
    title: string;
    objectives: string[];
    sections: string[];
    text: string;
    truncated: boolean;
  }[];
}

const ANSWER_KEY = /^(उत्तरमाला|उत्तर कुंजी|answers?( to| key)?\b|answer key|key to)/i;
const DEVANAGARI = /[\u0900-\u097F]/;

function isNoise(line: string, headers: Set<string>): boolean {
  if (headers.has(line)) return true;
  if (/^[\d\s.,()|ivx-]+$/i.test(line)) return true; // page numbers, "(ii)", "8 8 8"
  if (/^(===|©|National Institute of Open Schooling)/i.test(line)) return true;
  return false;
}

/** Lines printed on many pages (book title, subject name, level) are running headers. */
function runningHeaders(pages: string[][]): Set<string> {
  const freq = new Map<string, number>();
  for (const lines of pages) for (const l of new Set(lines)) if (l.length <= 60) freq.set(l, (freq.get(l) ?? 0) + 1);
  const threshold = Math.max(6, Math.round(pages.length * 0.25));
  return new Set([...freq].filter(([, n]) => n >= threshold).map(([l]) => l));
}

async function loadPages(code: string, book: ExtractedBook): Promise<string[][]> {
  if (book.textSource === 'ocr') {
    return readOcrPages(path.join(CACHE_DIR, `${code}.ocr.txt`), book.pdfPageCount);
  }
  return readPdfLines(path.join(CACHE_DIR, `${code}.pdf`));
}

async function extract(code: string): Promise<LessonTextFile> {
  const book = JSON.parse(fs.readFileSync(path.join(SEED_DIR, `${code}.extracted.json`), 'utf8')) as ExtractedBook;
  const pages = await loadPages(code, book);
  const headers = runningHeaders(pages);
  const language = pages.slice(0, 20).flat().join(' ').match(new RegExp(DEVANAGARI, 'g'))?.length ?? 0;

  const lessons = book.lessons.map((l) => {
    const kept: string[] = [];
    for (const line of pages.slice(l.pdfStartPage - 1, l.pdfEndPage).flat()) {
      const t = line.replace(/\s+/g, ' ').trim();
      if (!t) continue;
      if (ANSWER_KEY.test(t)) break; // answer keys come last in a lesson
      if (!isNoise(t, headers)) kept.push(t);
    }
    // Rejoin wrapped lines; keep a line break after sentence ends and short heading-like lines.
    let text = '';
    for (const t of kept) {
      const endsBlock = /[।.?!:;)"”]$/.test(t) || t.length < 45;
      text += t + (endsBlock ? '\n' : ' ');
    }
    text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const truncated = text.length > MAX_CHARS;
    if (truncated) text = text.slice(0, MAX_CHARS).replace(/\s+\S*$/, '');
    return {
      lessonNumber: l.lessonNumber,
      title: l.title,
      objectives: l.objectives,
      sections: l.sections,
      text,
      truncated,
    };
  });

  return {
    subjectCode: code,
    language: language > 200 ? 'hi' : 'en',
    textSource: book.textSource,
    sourcePdfUrl: book.sourcePdfUrl,
    lessons,
  };
}

async function main() {
  const args = process.argv.slice(2);
  const codes = args.length
    ? args
    : fs
        .readdirSync(SEED_DIR)
        .filter((f) => f.endsWith('.extracted.json'))
        .map((f) => f.replace('.extracted.json', ''))
        .sort();
  for (const code of codes) {
    const out = await extract(code);
    fs.writeFileSync(path.join(SEED_DIR, `${code}.lesson-text.json`), JSON.stringify(out, null, 2) + '\n');
    const chars = out.lessons.map((l) => l.text.length);
    const empty = out.lessons.filter((l) => l.text.length < 300).map((l) => l.lessonNumber);
    console.log(
      `[${code}] ${out.language} lessons=${out.lessons.length} chars min/avg/max=${Math.min(...chars)}/${Math.round(
        chars.reduce((a, b) => a + b, 0) / chars.length
      )}/${Math.max(...chars)} truncated=${out.lessons.filter((l) => l.truncated).length}${empty.length ? ` SHORT=${empty.join(',')}` : ''}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
