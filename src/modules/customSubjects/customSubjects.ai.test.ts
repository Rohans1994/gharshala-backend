import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, describe, mock, test } from 'node:test';
import { createFakeDb } from './fakeDb.testutil';

/**
 * The AI path of custom subject plans, against a local mock of the Anthropic Messages API (the SDK
 * honours ANTHROPIC_BASE_URL). The service is imported after the keys are set. No network calls.
 */
type Service = typeof import('./customSubjects.service');
type Supabase = typeof import('../../lib/supabase');

const requests: { tool: string; prompt: string }[] = [];
let responses: { status: number; body: unknown }[] = [];
let server: http.Server;
let service: Service;
let supabase: Supabase;

const toolMessage = (name: string, input: unknown) => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-test',
  content: [{ type: 'tool_use', id: 'toolu_1', name, input }],
  stop_reason: 'tool_use',
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 10 },
});

const outline = (n: number) =>
  toolMessage('save_chapter_outline', {
    chapters: Array.from({ length: n }, (_, i) => ({
      chapterNumber: i + 1,
      title: i === 2 ? 'Cooking a board-game snack' : `Chess step ${i + 1}`,
      summary: `Step ${i + 1} of chess.`,
      learningGoals: [`I can do step ${i + 1}.`],
      keyIdeas: ['board'],
      kind: 'skill',
    })),
  });
const details = (numbers: number[]) =>
  toolMessage('save_chapter_details', {
    chapters: numbers.map((n) => ({
      chapterNumber: n,
      sessionPlan: { learn: `Adult shows step ${n}.`, practice: 'Practise.', revise: 'Recap.', explore: 'Puzzle.' },
      adultLed: false,
      safetyNotes: '',
      project: { title: `Project ${n}`, steps: ['a', 'b', 'c'], materials: ['Paper'], outcome: 'Shown', successChecklist: ['x', 'y', 'z'] },
      checkQuestions: [`Question ${n}a?`, `Question ${n}b?`, `Question ${n}c?`],
    })),
  });
const serverError = { status: 400, body: { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } } };

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      requests.push({ tool: body.tool_choice?.name, prompt: body.messages?.[0]?.content ?? '' });
      const next = responses.shift() ?? { status: 500, body: { type: 'error', error: { type: 'api_error', message: 'no mock' } } };
      res.writeHead(next.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
  process.env.ANTHROPIC_MODEL = 'claude-test';
  process.env.GEMINI_API_KEY = '';
  process.env.AI_PROVIDER = 'auto';
  service = await import('./customSubjects.service');
  supabase = await import('../../lib/supabase');
});
after(() => server.close());
afterEach(() => mock.restoreAll());

const INPUT = { name: 'Chess', stageCode: 'LEVEL_B' as const, childAgeYears: 9, targetWeeks: 20, sessionsPerWeek: 2 };

function setupDb() {
  const db = createFakeDb({ custom_subjects: [{ id: 'sub-1', kid_id: 'kid', subject_code: 'CUSTOM-CHESS', name: 'Chess', status: 'generating' }] });
  mock.method(supabase.supabaseAdmin, 'from', (t: string) => db.from(t));
  return db;
}

describe('AI plan', () => {
  test('outline, then details in batches of 4; safety rules applied', async () => {
    const db = setupDb();
    requests.length = 0;
    responses = [
      { status: 200, body: outline(13) },
      { status: 200, body: details([1, 2, 3, 4]) },
      { status: 200, body: details([5, 6, 7, 8]) },
      { status: 200, body: details([9, 10, 11, 12]) },
      { status: 200, body: details([13]) },
    ];
    await service.generateCurriculum('sub-1', INPUT);
    assert.deepEqual(requests.map((r) => r.tool), ['save_chapter_outline', ...Array(4).fill('save_chapter_details')]);
    assert.match(requests[0].prompt, /exactly 13 chapters/);
    const subject = db.tables.custom_subjects[0];
    assert.equal(subject.status, 'ready');
    assert.equal(subject.source, 'ai');
    assert.equal(subject.provider, 'claude');
    assert.equal(subject.last_error, null);
    const chapters = db.tables.custom_subject_chapters.sort((a, b) => Number(a.chapter_number) - Number(b.chapter_number));
    assert.equal(chapters.length, 13);
    assert.equal((chapters[12].project as { title: string }).title, 'Project 13');
    assert.equal(chapters[12].kind, 'project');
    assert.equal(chapters[2].adult_led, true, '"Cooking" makes chapter 3 adult-led');
    assert.equal(chapters[0].adult_led, false);
  });

  test('a failed details batch keeps the AI chapters and uses template details for that batch', async () => {
    const db = setupDb();
    responses = [
      { status: 200, body: outline(13) },
      { status: 200, body: details([1, 2, 3, 4]) },
      serverError,
      { status: 200, body: details([9, 10, 11, 12]) },
      { status: 200, body: details([13]) },
    ];
    await service.generateCurriculum('sub-1', INPUT);
    const subject = db.tables.custom_subjects[0];
    assert.equal(subject.status, 'ready');
    assert.match(String(subject.last_error), /4 chapter\(s\) use template details/);
    const c6 = db.tables.custom_subject_chapters.find((c) => c.chapter_number === 6)!;
    assert.equal(c6.title, 'Chess step 6');
    assert.match((c6.project as { title: string }).title, /Chess: Chess step 6/);
  });

  test('no usable outline: the template plan is saved', async () => {
    const db = setupDb();
    responses = [serverError];
    await service.generateCurriculum('sub-1', INPUT);
    const subject = db.tables.custom_subjects[0];
    assert.equal(subject.status, 'ready');
    assert.equal(subject.source, 'template');
    assert.equal(db.tables.custom_subject_chapters.length, 13);
  });
});
