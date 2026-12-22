import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import {
  applySafetyRules,
  buildDetailsPrompt,
  buildOutlinePrompt,
  chapterContentForTest,
  chapterCountFor,
  customSubjectCode,
  normaliseDetails,
  normaliseOutline,
  referenceNote,
  templateOutline,
} from './customSubjects.curriculum';
import { editChapterBody, ensureSubjectBody } from './customSubjects.schemas';
import {
  customChapterForTest,
  editCustomChapter,
  ensureCustomSubject,
  generateCurriculum,
  listCustomSubjects,
  regenerateCustomSubject,
} from './customSubjects.service';
import { createFakeDb } from './fakeDb.testutil';

const KID = '11111111-1111-4111-8111-111111111111';
const PARENT = '22222222-2222-4222-8222-222222222222';
const INPUT = { name: 'Chess', stageCode: 'LEVEL_B' as const, childAgeYears: 9, targetWeeks: 20, sessionsPerWeek: 2, otherSubjects: ['Mathematics'] };

const outlineAnswer = (n: number, over: Record<string, unknown> = {}) => ({
  chapters: Array.from({ length: n }, (_, i) => ({
    chapterNumber: i + 1,
    title: `Chapter ${i + 1}: Chess idea ${i + 1}`,
    summary: `Learn chess idea ${i + 1}.`,
    learningGoals: [`I can use idea ${i + 1}.`, 'I can explain it.'],
    keyIdeas: ['board', `idea ${i + 1}`],
    kind: 'skill',
    ...over,
  })),
});

describe('plan size and codes', () => {
  it('uses the Tests tab code for custom subjects', () => {
    assert.equal(customSubjectCode('Chess'), 'CUSTOM-CHESS');
    assert.equal(customSubjectCode('Carnatic Music (vocal)'), 'CUSTOM-CARNATIC-MUSIC-VOC');
    assert.equal(customSubjectCode('Western classical guitar'), 'CUSTOM-WESTERN-CLASSICAL-');
    assert.equal(customSubjectCode('!!!'), 'CUSTOM-SUBJ');
  });
  it('sizes the plan from weeks × weekly sessions ÷ 3, between 8 and 16', () => {
    assert.equal(chapterCountFor(20, 2), 13);
    assert.equal(chapterCountFor(8, 1), 8);
    assert.equal(chapterCountFor(40, 3), 16);
  });
});

describe('prompts', () => {
  it('carry the child, the level note, the fundamentals and the exact chapter count', () => {
    const p = buildOutlinePrompt(INPUT, 13);
    assert.match(p, /Subject \(chosen by the parents\): Chess/);
    assert.match(p, /9 years old, NIOS OBE Level B/);
    assert.match(p, /NCF Preparatory stage/);
    assert.match(p, /Fundamentals first/);
    assert.match(p, /exactly 13 chapters/);
    assert.match(p, /also studies: Mathematics/);
    assert.match(referenceNote('LEVEL_C'), /NCF Middle stage/);
    const outline = normaliseOutline(outlineAnswer(13), 13)!;
    const d = buildDetailsPrompt(INPUT, outline, outline.slice(0, 4));
    assert.match(d, /Chapter 4: Chess idea 4/);
    assert.doesNotMatch(d, /Chapter 5: Chess idea 5\n  Summary/);
  });
});

describe('outline checks', () => {
  it('cleans titles and marks the last chapter as the project', () => {
    const o = normaliseOutline(outlineAnswer(8), 8)!;
    assert.equal(o[0].title, 'Chess idea 1');
    assert.equal(o[7].kind, 'project');
  });
  it('rejects too few chapters, duplicate titles and missing goals', () => {
    assert.equal(normaliseOutline(outlineAnswer(7), 8), null);
    assert.equal(normaliseOutline(outlineAnswer(8, { title: 'Same' }), 8), null);
    assert.equal(normaliseOutline(outlineAnswer(8, { learningGoals: [] }), 8), null);
  });
});

describe('detail checks', () => {
  const batch = normaliseOutline(outlineAnswer(8), 8)!.slice(0, 2);
  const good = (n: number) => ({
    chapterNumber: n,
    sessionPlan: { learn: 'An adult shows it.', practice: 'Practise it.', revise: 'Recap.', explore: 'Try a puzzle.' },
    adultLed: false,
    safetyNotes: '',
    project: { title: 'Make a chess poster', steps: ['Draw', 'Colour', 'Show'], materials: ['Paper'], outcome: 'A poster', successChecklist: ['a', 'b', 'c'] },
    checkQuestions: ['How does the knight move?', 'What is check?', 'What is a fork?'],
  });
  it('accepts a complete batch keyed by chapter number', () => {
    const d = normaliseDetails({ chapters: [good(1), good(2)] }, batch)!;
    assert.equal(d.size, 2);
    assert.equal(d.get(2)!.project.title, 'Make a chess poster');
  });
  it('rejects a batch with a chapter missing its project or questions', () => {
    assert.equal(normaliseDetails({ chapters: [good(1)] }, batch), null);
    assert.equal(normaliseDetails({ chapters: [good(1), { ...good(2), checkQuestions: [] }] }, batch), null);
  });
});

describe('safety rules', () => {
  it('makes chapters with tools, heat or cooking adult-led with a note', () => {
    const r = applySafetyRules({ adultLed: false, safetyNotes: '' }, 'Cut the paper with scissors and glue it');
    assert.equal(r.adultLed, true);
    assert.match(r.safetyNotes, /adult must stay/);
    assert.deepEqual(applySafetyRules({ adultLed: false, safetyNotes: '' }, 'Draw the chess board'), { adultLed: false, safetyNotes: '' });
    assert.equal(applySafetyRules({ adultLed: false, safetyNotes: 'Mind the stove' }, 'Cook dal').safetyNotes, 'Mind the stove');
  });
});

describe('template plan', () => {
  it('has the exact count, unique titles and a showcase at the end', () => {
    for (const n of [8, 13, 16]) {
      const t = templateOutline('Chess', n);
      assert.equal(t.length, n);
      assert.equal(new Set(t.map((c) => c.title)).size, n);
      assert.equal(t[n - 1].kind, 'project');
      assert.match(t[n - 1].title, /Showcase: my Chess project/);
    }
  });
});

describe('validation', () => {
  it('ensure body: name, level, weeks and sessions', () => {
    assert.equal(ensureSubjectBody.safeParse(INPUT).success, true);
    assert.equal(ensureSubjectBody.safeParse({ ...INPUT, name: '' }).success, false);
    assert.equal(ensureSubjectBody.safeParse({ ...INPUT, targetWeeks: 2 }).success, false);
    assert.equal(ensureSubjectBody.parse({ ...INPUT, sessionsPerWeek: undefined }).sessionsPerWeek, 2);
  });
  it('edit body: at least one known field', () => {
    assert.equal(editChapterBody.safeParse({}).success, false);
    assert.equal(editChapterBody.safeParse({ title: 'Openings' }).success, true);
    assert.equal(editChapterBody.safeParse({ adultLed: false }).success, false);
  });
});

// ---------------------------------------------------------------------------------------------
// Service (in-memory database; no AI provider in tests, so plans use the template)
// ---------------------------------------------------------------------------------------------

describe('service', () => {
  let db: ReturnType<typeof createFakeDb>;
  beforeEach(() => {
    db = createFakeDb({ kids: [{ id: KID, parent_id: PARENT, name: 'Aarav' }] });
    mock.method(supabaseAdmin, 'from', (t: string) => db.from(t));
  });
  afterEach(() => mock.restoreAll());

  const settle = async () => {
    for (let i = 0; i < 50 && db.tables.custom_subjects.some((s) => s.status === 'generating' || s.status === 'detailing'); i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
  };

  it('creates a plan right away and fills it (template when no AI is configured)', async () => {
    const first = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    assert.equal(first.subjectCode, 'CUSTOM-CHESS');
    assert.equal(first.status, 'generating');
    assert.equal(first.inProgress, true);
    await settle();
    const { subjects } = await listCustomSubjects(PARENT, KID);
    assert.equal(subjects.length, 1);
    const s = subjects[0];
    assert.equal(s.status, 'ready');
    assert.equal(s.source, 'template');
    assert.equal(s.chapters.length, 13);
    assert.ok(s.chapters.every((c) => c.project && c.sessionPlan && c.checkQuestions.length >= 2));
    // Ensuring again returns the stored plan (no second row, no new generation).
    const again = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    assert.equal(again.id, s.id);
    assert.equal(db.tables.custom_subjects.length, 1);
  });

  it('refuses other parents', async () => {
    await assert.rejects(ensureCustomSubject('33333333-3333-4333-8333-333333333333', KID, ensureSubjectBody.parse(INPUT)), (e) => e instanceof ApiError && e.status === 404);
  });

  it('allows 2 regenerations of an AI plan; template plans are retried for free', async () => {
    const s = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    await settle();
    // Template plan: free retry.
    const retry = await regenerateCustomSubject(PARENT, KID, s.id, {});
    assert.equal(retry.regenerationsUsed, 0);
    await settle();
    // Pretend it became an AI plan.
    Object.assign(db.tables.custom_subjects[0], { source: 'ai', status: 'ready' });
    assert.equal((await regenerateCustomSubject(PARENT, KID, s.id, { targetWeeks: 30 })).regenerationsUsed, 1);
    await settle();
    Object.assign(db.tables.custom_subjects[0], { source: 'ai', status: 'ready' });
    const second = await regenerateCustomSubject(PARENT, KID, s.id, {});
    assert.equal(second.regenerationsUsed, 2);
    assert.equal(second.regenerationsLeft, 0);
    await settle();
    Object.assign(db.tables.custom_subjects[0], { source: 'ai', status: 'ready' });
    await assert.rejects(regenerateCustomSubject(PARENT, KID, s.id, {}), (e) => e instanceof ApiError && e.status === 409);
    // The new inputs were kept: 30 weeks × 2 ÷ 3 = 20 → 16 chapters.
    assert.equal((db.tables.custom_subjects[0].generation_input as { targetWeeks: number }).targetWeeks, 30);
  });

  it('does not regenerate while a plan is being written', async () => {
    const s = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    Object.assign(db.tables.custom_subjects[0], { status: 'detailing', generation_started_at: new Date().toISOString() });
    await assert.rejects(regenerateCustomSubject(PARENT, KID, s.id, {}), (e) => e instanceof ApiError && e.status === 409);
    await settle();
  });

  it('restarts an interrupted plan without using a regeneration', async () => {
    const s = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    await settle();
    Object.assign(db.tables.custom_subjects[0], { status: 'generating', generation_started_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    const restarted = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    assert.equal(restarted.id, s.id);
    assert.equal(restarted.regenerationsUsed, 0);
    await settle();
    assert.equal(db.tables.custom_subjects[0].status, 'ready');
  });

  it('saves a parent edit and keeps the safety rules', async () => {
    const s = await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    await settle();
    const edited = await editCustomChapter(PARENT, KID, s.id, 3, { title: 'Bake a chess-board cake', project: { title: 'Cake board' } });
    const c3 = edited.chapters.find((c) => c.chapterNumber === 3)!;
    assert.equal(c3.title, 'Bake a chess-board cake');
    assert.equal(c3.project!.title, 'Cake board');
    assert.equal(c3.project!.steps.length > 0, true, 'other project fields kept');
    assert.equal(c3.editedByParent, true);
    assert.equal(c3.adultLed, true, 'baking makes it adult-led');
    await assert.rejects(editCustomChapter(PARENT, KID, s.id, 99, { title: 'x' }), (e) => e instanceof ApiError && e.status === 404);
  });

  it('gives tests the stored chapter content', async () => {
    await ensureCustomSubject(PARENT, KID, ensureSubjectBody.parse(INPUT));
    await settle();
    const ctx = await customChapterForTest(KID, 'custom-chess', 2);
    assert.ok(ctx);
    assert.match(ctx!.content, /Subject: Chess/);
    assert.match(ctx!.content, /Lesson title: Words, tools and materials/);
    assert.match(ctx!.content, /Weekend project:/);
    assert.ok(ctx!.subTopics.length > 0);
    assert.equal(await customChapterForTest(KID, 'CUSTOM-CHESS', 40), null);
    assert.equal(await customChapterForTest(KID, 'CUSTOM-NOPE', 1), null);
  });

  it('lists nothing (no error) before the migration is applied', async () => {
    mock.restoreAll();
    mock.method(supabaseAdmin, 'from', (t: string) => {
      if (t === 'kids') return db.from(t);
      const q: any = { select: () => q, eq: () => q, order: () => q, then: (r: (v: unknown) => void) => r({ data: null, error: { code: 'PGRST205' } }) };
      return q;
    });
    assert.deepEqual(await listCustomSubjects(PARENT, KID), { subjects: [] });
  });

  it('a failed generation still leaves a usable template plan', async () => {
    db.tables.custom_subjects.push({ id: 'sub-1', kid_id: KID, subject_code: 'CUSTOM-X', name: 'X', status: 'generating' });
    await generateCurriculum('sub-1', { ...INPUT, name: 'X' });
    assert.equal(db.tables.custom_subjects[0].status, 'ready');
    assert.equal(db.tables.custom_subject_chapters.filter((c) => c.custom_subject_id === 'sub-1').length, 13);
  });
});

describe('chapter content for tests', () => {
  it('includes goals, key ideas, the session plan, project and check questions', () => {
    const text = chapterContentForTest('Chess', {
      chapterNumber: 1,
      title: 'How pieces move',
      summary: 'Each piece moves differently.',
      learningGoals: ['I can move the knight.'],
      keyIdeas: ['knight', 'bishop'],
      kind: 'skill',
      sessionPlan: { learn: 'Adult shows moves.', practice: 'Move pieces.', revise: 'Quiz.', explore: 'Puzzle.' },
      adultLed: false,
      safetyNotes: '',
      project: { title: 'Piece cards', steps: ['Draw cards'], materials: ['Paper'], outcome: 'Cards', successChecklist: [] },
      checkQuestions: ['How does the knight move?'],
      editedByParent: false,
    });
    for (const s of ['Lesson title: How pieces move', 'I can move the knight.', 'knight, bishop', 'Learn: Adult shows moves.', 'Weekend project: Piece cards', 'How does the knight move?']) {
      assert.ok(text.includes(s), s);
    }
  });
});

describe('test prompt for a custom chapter', () => {
  it('says the content is the chapter plan the child followed, not an NIOS book', async () => {
    const { buildLessonTestPrompt } = await import('../lessons/lessons.ai');
    const p = buildLessonTestPrompt({
      stageCode: 'LEVEL_B',
      subjectCode: 'CUSTOM-CHESS',
      subjectName: 'Chess',
      lessonNumber: 1,
      lessonTitle: 'Chess · Lesson 1: How pieces move',
      setNumber: 1,
      excludedQuestionStems: [],
      lessonContent: 'Lesson title: How pieces move',
      lessonContentSource: 'custom_chapter',
    });
    assert.match(p, /the chapter plan the child followed/);
    assert.doesNotMatch(p, /official NIOS book/);
    assert.match(p, /Every question, correct answer, explanation and model answer must come from the LESSON CONTENT/);
  });
});

describe('test prompt for Marathi (A111 / B111 / C111)', () => {
  it('asks for simple Marathi for a second-language learner, from the lesson titles only', async () => {
    const { buildLessonTestPrompt } = await import('../lessons/lessons.ai');
    const p = buildLessonTestPrompt({
      stageCode: 'LEVEL_A',
      subjectCode: 'A111',
      subjectName: 'Marathi',
      lessonNumber: 3,
      lessonTitle: 'Marathi A111 · Lesson 3: Class 1 — अक्षरगट क्र. १ — क म ल अ आ',
      setNumber: 1,
      excludedQuestionStems: [],
      lessonLanguage: 'mr',
    });
    assert.match(p, /Marathi as a second language/);
    assert.match(p, /simple Marathi \(Devanagari script\)/);
    assert.match(p, /Do not invent quotations from the book/);
    assert.doesNotMatch(p, /simple Hindi/);
  });
});
