/**
 * Finds the text of the NIOS lesson a test is being written for (src/data/niosLessonContent.ts,
 * extracted from the official SLM books), so test questions come from what the child studied.
 *
 * Matching is conservative: the lesson number must exist in that subject's book AND its title must
 * match the title the app sent. If they disagree, the lesson is searched by title; if nothing
 * matches, no context is used (a generic test is better than a test about a different lesson).
 */
import { NIOS_LESSON_CONTENT, type NiosLessonContent } from '../../data/niosLessonContent';

export interface LessonContext {
  subjectCode: string;
  language: 'hi' | 'en';
  lesson: NiosLessonContent;
}

/** Letters and digits only (Latin and Devanagari), lower-cased, single-spaced. */
const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** "Maths B103 · Lesson 1: Numbers" -> "numbers"; plain titles are returned normalised. */
function titleFromAppLabel(lessonTitle: string): string {
  const afterLesson = lessonTitle.match(/lesson\s*\d+\s*[:·.-]\s*(.+)$/i)?.[1] ?? lessonTitle;
  return normalise(afterLesson);
}

function titlesMatch(bookTitle: string, appTitle: string): boolean {
  const a = normalise(bookTitle);
  const b = titleFromAppLabel(appTitle);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  // Word overlap (book titles are sometimes cleaned or re-cased in the app).
  const wa = new Set(a.split(' ').filter((w) => w.length > 2));
  const wb = b.split(' ').filter((w) => w.length > 2);
  if (wa.size === 0 || wb.length === 0) return false;
  const shared = wb.filter((w) => wa.has(w)).length;
  return shared / Math.max(wa.size, wb.length) >= 0.6;
}

export function findLessonContext(subjectCode: string, lessonNumber: number, lessonTitle: string): LessonContext | null {
  const code = subjectCode.trim().toUpperCase();
  const book = NIOS_LESSON_CONTENT[code];
  if (!book) return null;
  const byNumber = book.lessons.find((l) => l.lessonNumber === lessonNumber);
  if (byNumber && titlesMatch(byNumber.title, lessonTitle)) {
    return { subjectCode: code, language: book.language, lesson: byNumber };
  }
  const byTitle = book.lessons.find((l) => titlesMatch(l.title, lessonTitle));
  return byTitle ? { subjectCode: code, language: book.language, lesson: byTitle } : null;
}

/** Characters of lesson text sent to the model (keeps prompts bounded). */
export const PROMPT_TEXT_LIMIT = 12000;

/** The lesson content block placed in the test-generation prompt. */
export function lessonContextForPrompt(ctx: LessonContext): string {
  const { lesson } = ctx;
  const parts = [
    `Lesson title: ${lesson.title}`,
    lesson.objectives.length ? `What the child learns in this lesson:\n- ${lesson.objectives.join('\n- ')}` : '',
    lesson.sections.length ? `Sections:\n- ${lesson.sections.join('\n- ')}` : '',
    `Lesson text from the NIOS book:\n"""\n${lesson.text.slice(0, PROMPT_TEXT_LIMIT)}\n"""`,
  ];
  return parts.filter(Boolean).join('\n\n');
}

/** Subtopics for the deterministic fallback paper: the lesson's own sections and objectives. */
export function lessonSubTopics(ctx: LessonContext): string[] {
  const sections = ctx.lesson.sections.map((s) => s.replace(/^\d+\.\d+\s*/, '').trim());
  return [...sections, ...ctx.lesson.objectives]
    .map((s) => s.replace(/[।.;:]+$/, '').trim())
    .filter((s) => s.length >= 3 && s.length <= 120)
    .slice(0, 10);
}
