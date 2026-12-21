import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { createAttemptBody, howToParams, labParams } from './scienceLabs.schemas';
import { getHowToPlayback, getKidProgress, listScienceLabs, saveAttempt, summariseAttempts } from './scienceLabs.service';

type Result = { data: unknown; error: { code?: string; message?: string } | null };

/** Mocks supabaseAdmin.from(table) with one result per table and records the filters used. */
function mockTables(results: Record<string, Result>) {
  const calls: { table: string; op: string; args: unknown[] }[] = [];
  mock.method(supabaseAdmin, 'from', (table: string) => {
    const result = results[table];
    assert.ok(result, `unexpected table ${table}`);
    const q: Record<string, unknown> = {};
    const rec = (op: string) => (...args: unknown[]) => (calls.push({ table, op, args }), q);
    Object.assign(q, {
      select: rec('select'),
      eq: rec('eq'),
      in: rec('in'),
      order: rec('order'),
      limit: rec('limit'),
      insert: rec('insert'),
      maybeSingle: async () => result,
      single: async () => result,
      then: (resolve: (v: unknown) => void) => resolve(result),
    });
    return q;
  });
  return calls;
}

const LAB = {
  id: 'lab-1', slug: 'soil-water', stage_code: 'LEVEL_B', subject_code: 'B102', lesson_number: 8,
  title_en: 'Which soil holds water?', title_hi: 'कौन-सी मिट्टी पानी रोकती है?',
  source_en: 'EVS · Lesson 8', source_hi: null, blurb_en: 'Pour water', blurb_hi: null,
  skills_en: ['Predict and test'], skills_hi: [], minutes: 15, entry_path: '/labs/soil-water/index.html',
  visibility: 'public', status: 'published',
};
const KID = '11111111-1111-4111-8111-111111111111';

describe('science lab schemas', () => {
  it('accepts lab slugs and 2-letter languages only', () => {
    assert.equal(labParams.safeParse({ slug: 'soil-water' }).success, true);
    assert.equal(labParams.safeParse({ slug: '../etc' }).success, false);
    assert.equal(howToParams.safeParse({ slug: 'soil-water', language: 'hi' }).success, true);
    assert.equal(howToParams.safeParse({ slug: 'soil-water', language: 'hindi' }).success, false);
  });

  it('keeps results small and flat', () => {
    assert.equal(createAttemptBody.safeParse({ kidId: KID, mode: 'test', input: { soil: 'clay' }, outcome: { mlOut: 20 }, correct: true }).success, true);
    assert.equal(createAttemptBody.safeParse({ kidId: KID, mode: 'test', input: { nested: { a: 1 } } }).success, false);
    const many = Object.fromEntries(Array.from({ length: 13 }, (_, i) => [`k${i}`, i]));
    assert.equal(createAttemptBody.safeParse({ kidId: KID, mode: 'test', input: many }).success, false);
    assert.equal(createAttemptBody.safeParse({ kidId: 'x', mode: 'test' }).success, false);
    assert.equal(createAttemptBody.safeParse({ kidId: KID, mode: 'quiz' }).success, false);
  });
});

describe('science lab service', () => {
  afterEach(() => mock.restoreAll());

  it('lists only public experiments for visitors, with their published how-to videos', async () => {
    const calls = mockTables({
      science_labs: { data: [LAB], error: null },
      science_lab_videos: { data: [{ lab_id: 'lab-1', language: 'hi', duration_seconds: 130 }, { lab_id: 'lab-1', language: 'en', duration_seconds: 120 }], error: null },
    });
    const { labs } = await listScienceLabs({}, false);
    const eqs = calls.filter((c) => c.table === 'science_labs' && c.op === 'eq').map((c) => c.args);
    assert.deepEqual(eqs, [['status', 'published'], ['visibility', 'public']]);
    assert.equal(labs[0].slug, 'soil-water');
    assert.deepEqual(labs[0].howTo, [{ language: 'en', durationSeconds: 120 }, { language: 'hi', durationSeconds: 130 }]);
  });

  it('does not filter by visibility for signed-in parents', async () => {
    const calls = mockTables({ science_labs: { data: [], error: null } });
    await listScienceLabs({ stageCode: 'LEVEL_C' }, true);
    const eqs = calls.filter((c) => c.op === 'eq').map((c) => c.args);
    assert.deepEqual(eqs, [['status', 'published'], ['stage_code', 'LEVEL_C']]);
  });

  it('returns no experiments before the migration is applied', async () => {
    mockTables({ science_labs: { data: null, error: { code: 'PGRST205', message: 'missing' } } });
    assert.deepEqual(await listScienceLabs({}, false), { labs: [] });
  });

  it('gives a player link for a public experiment to anyone', async () => {
    mockTables({
      science_labs: { data: LAB, error: null },
      science_lab_videos: { data: { title: 'How to', provider: 'bunny', provider_library_id: '839112', provider_video_id: 'guid-9', status: 'published' }, error: null },
    });
    const play = await getHowToPlayback('soil-water', 'en', false);
    assert.match(play.embedUrl, /^https:\/\/player\.mediadelivery\.net\/embed\/839112\/guid-9\?/);
  });

  it('hides members-only experiments and unpublished videos from visitors', async () => {
    mockTables({ science_labs: { data: { ...LAB, visibility: 'members' }, error: null } });
    await assert.rejects(getHowToPlayback('soil-water', 'en', false), (e: ApiError) => e.status === 404);
    mock.restoreAll();
    mockTables({
      science_labs: { data: LAB, error: null },
      science_lab_videos: { data: { title: 'x', provider: 'bunny', provider_library_id: null, provider_video_id: 'g', status: 'processing' }, error: null },
    });
    await assert.rejects(getHowToPlayback('soil-water', 'en', true), (e: ApiError) => e.status === 404);
  });

  it('saves a result only for the parent\'s own child', async () => {
    mockTables({ kids: { data: null, error: null } });
    await assert.rejects(saveAttempt('parent-1', 'soil-water', { kidId: KID, mode: 'test', input: {}, outcome: {} }), (e: ApiError) => e.status === 404);
    mock.restoreAll();
    const calls = mockTables({
      kids: { data: { id: KID, parent_id: 'parent-1' }, error: null },
      science_labs: { data: LAB, error: null },
      science_lab_attempts: { data: { id: 'att-1', created_at: '2026-12-19T10:00:00Z' }, error: null },
    });
    const saved = await saveAttempt('parent-1', 'soil-water', { kidId: KID, mode: 'challenge', input: { crop: 'rice' }, outcome: {}, correct: true });
    assert.deepEqual(saved, { id: 'att-1', createdAt: '2026-12-19T10:00:00Z' });
    const insert = calls.find((c) => c.op === 'insert');
    assert.deepEqual(insert?.args[0], { parent_id: 'parent-1', kid_id: KID, lab_id: 'lab-1', mode: 'challenge', input: { crop: 'rice' }, outcome: {}, correct: true });
  });

  it('adds up a child\'s results per experiment', () => {
    const rows = [
      { lab_id: 'lab-1', mode: 'test', correct: true, created_at: '2026-12-18T10:00:00Z' },
      { lab_id: 'lab-1', mode: 'test', correct: false, created_at: '2026-12-19T10:00:00Z' },
      { lab_id: 'lab-1', mode: 'challenge', correct: true, created_at: '2026-12-17T10:00:00Z' },
      { lab_id: 'gone', mode: 'test', correct: true, created_at: '2026-12-19T11:00:00Z' },
    ];
    assert.deepEqual(summariseAttempts(rows, new Map([['lab-1', 'soil-water']])), [
      { slug: 'soil-water', tests: 2, testsCorrect: 1, challenges: 1, challengesCorrect: 1, lastPlayedAt: '2026-12-19T10:00:00Z' },
    ]);
  });

  it('returns empty progress when a child has no results', async () => {
    mockTables({ kids: { data: { id: KID, parent_id: 'p' }, error: null }, science_lab_attempts: { data: [], error: null } });
    assert.deepEqual(await getKidProgress('p', KID), { progress: [] });
  });
});
