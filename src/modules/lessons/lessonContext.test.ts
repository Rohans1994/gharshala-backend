import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildDeterministicLessonTestPaper } from './lessons.engine';
import { NIOS_LESSON_CONTENT } from '../../data/niosLessonContent';
import { PROMPT_TEXT_LIMIT, findLessonContext, lessonContextForPrompt, lessonSubTopics } from './lessonContext';

describe('findLessonContext', () => {
  test('matches an English-medium lesson by number and title (book titles are upper-case)', () => {
    const ctx = findLessonContext('B103', 1, 'Maths B103 · Lesson 1: Numbers');
    assert.ok(ctx);
    assert.equal(ctx.language, 'en');
    assert.equal(ctx.lesson.lessonNumber, 1);
    assert.match(ctx.lesson.text, /place value|numbers/i);
  });

  test('matches a Hindi lesson; the content is Hindi text from the book', () => {
    const ctx = findLessonContext('B101', 2, 'Hindi B101 · Lesson 2: नमक का दारोगा');
    assert.ok(ctx);
    assert.equal(ctx.language, 'hi');
    assert.equal(ctx.lesson.title, 'नमक का दारोगा');
    assert.match(ctx.lesson.text, /दारोगा/);
    assert.doesNotMatch(ctx.lesson.text, /उत्तरमाला/, 'answer keys are removed');
  });

  test('finds the lesson by title when the number disagrees', () => {
    const ctx = findLessonContext('B101', 9, 'Hindi B101 · Lesson 2: नमक का दारोगा');
    assert.equal(ctx?.lesson.lessonNumber, 2);
  });

  test('no context for a title that is not in the book, or a subject without a book', () => {
    assert.equal(findLessonContext('B103', 1, 'Maths B103 · Lesson 1: Photosynthesis in Plants'), null);
    assert.equal(findLessonContext('B111', 1, 'Marathi · Lesson 1: Reading'), null);
    assert.equal(findLessonContext('CUSTOM-FINANCE', 1, 'Finance · Lesson 1'), null);
  });
});

describe('prompt and fallback content', () => {
  test('prompt includes objectives and bounded lesson text', () => {
    const ctx = findLessonContext('B102', 1, findTitle('B102', 1))!;
    const prompt = lessonContextForPrompt(ctx);
    assert.match(prompt, /Lesson text from the NIOS book/);
    assert.ok(prompt.length <= PROMPT_TEXT_LIMIT + 3000);
  });

  test('fallback paper uses the lesson\'s own sections / objectives', () => {
    const ctx = findLessonContext('B103', 1, 'Maths B103 · Lesson 1: Numbers')!;
    const subTopics = lessonSubTopics(ctx);
    assert.ok(subTopics.length >= 2);
    const paper = buildDeterministicLessonTestPaper({
      stageCode: 'LEVEL_B',
      subjectCode: 'B103',
      subjectName: 'Mathematics',
      lessonNumber: 1,
      lessonTitle: 'Maths B103 · Lesson 1: Numbers',
      setNumber: 1,
      lessonSubTopics: subTopics,
    });
    assert.equal(paper.mcqQuestions.length, 20);
    assert.ok(paper.mcqQuestions.some((q) => subTopics.some((s) => q.question.includes(s))));
  });
});

function findTitle(code: string, n: number): string {
  return NIOS_LESSON_CONTENT[code].lessons[n - 1].title;
}
