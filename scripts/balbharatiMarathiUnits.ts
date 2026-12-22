/**
 * Marathi (A111 / B111 / C111) study units from the Balbharati second-language books
 * (seed/balbharati-marathi/books.json). Shared by draftBalbharatiMarathiProjects.ts and
 * buildBalbharatiMarathiCatalog.ts.
 *
 * Each NIOS level uses every class book it covers, in order (A: Classes 1–3, B: 4–5, C: 6–8), so a
 * child starts at Class 1 and moves up. The books have many short items (letters, poems, picture
 * stories), so consecutive items of the same book are grouped into units sized to the level's plan:
 * one unit ≈ one study session's worth of new material at the ideal plan length.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SEED_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'seed', 'balbharati-marathi');

export interface BookLesson {
  n: number;
  title: string;
  printedPage: number;
  pdfPage: number;
}
export interface Book {
  bookId: string;
  classNumber: number;
  title: string;
  pdfUrl: string;
  pageOffset: number;
  lessons: BookLesson[];
}
export interface BooksFile {
  source: string;
  series: string;
  rights: string;
  levels: Record<string, number[]>;
  books: Book[];
}
export interface MarathiUnit {
  code: string;
  stageCode: 'LEVEL_A' | 'LEVEL_B' | 'LEVEL_C';
  /** 1-based unit number within the level (= lesson number in the app). */
  unitNumber: number;
  classNumber: number;
  book: Pick<Book, 'bookId' | 'title' | 'pdfUrl'>;
  items: BookLesson[];
}

/** Units per level: about 2 study sessions a week over the level's ideal plan (16 / 20 / 24 weeks). */
export const UNIT_TARGETS: Record<string, number> = { A111: 32, B111: 40, C111: 48 };
const STAGE: Record<string, MarathiUnit['stageCode']> = { A111: 'LEVEL_A', B111: 'LEVEL_B', C111: 'LEVEL_C' };

export function readBooks(): BooksFile {
  return JSON.parse(fs.readFileSync(path.join(SEED_DIR, 'books.json'), 'utf8')) as BooksFile;
}

/** Splits `n` into `parts` near-equal sizes (larger ones first). */
const evenSizes = (n: number, parts: number) =>
  Array.from({ length: parts }, (_, i) => Math.floor(n / parts) + (i < n % parts ? 1 : 0));

export function buildUnits(doc: BooksFile = readBooks()): MarathiUnit[] {
  const units: MarathiUnit[] = [];
  for (const [code, classes] of Object.entries(doc.levels)) {
    const books = classes.map((c) => doc.books.find((b) => b.classNumber === c)!).filter(Boolean);
    const total = books.reduce((n, b) => n + b.lessons.length, 0);
    const target = Math.min(UNIT_TARGETS[code] ?? total, total);
    // Units per book in proportion to its items (largest remainder), at least one each.
    const exact = books.map((b) => (b.lessons.length / total) * target);
    const perBook = exact.map((x) => Math.max(1, Math.floor(x)));
    let left = target - perBook.reduce((a, b) => a + b, 0);
    const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0]);
    for (const [, i] of order) {
      if (left <= 0) break;
      if (perBook[i] < books[i].lessons.length) {
        perBook[i]++;
        left--;
      }
    }
    let unitNumber = 0;
    books.forEach((b, bi) => {
      let start = 0;
      for (const size of evenSizes(b.lessons.length, perBook[bi])) {
        units.push({
          code,
          stageCode: STAGE[code],
          unitNumber: ++unitNumber,
          classNumber: b.classNumber,
          book: { bookId: b.bookId, title: b.title, pdfUrl: b.pdfUrl },
          items: b.lessons.slice(start, start + size),
        });
        start += size;
      }
    });
  }
  return units;
}

/** Stable key of a unit's content (the project draft is matched by it). */
export const unitKey = (u: MarathiUnit) => `${u.code}|class${u.classNumber}|${u.items.map((i) => i.n).join(',')}`;

/** "Class 1 — आला पाऊस आला (कविता) · शाळेचा पहिला दिवस (चित्रवर्णन)" */
export const unitTopic = (u: MarathiUnit) => `Class ${u.classNumber} — ${u.items.map((i) => i.title).join(' · ')}`;
