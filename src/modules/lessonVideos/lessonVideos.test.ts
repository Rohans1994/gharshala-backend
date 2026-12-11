import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { afterEach, describe, it, mock } from 'node:test';
import { buildEmbedUrl, bunnyVideoState } from '../../lib/bunnyStream';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { getLessonVideoPlayback, listLessonVideos } from './lessonVideos.service';
import { findDuplicateLessons, parseLessonVideoFileName, type ParsedLessonVideoFile } from './videoFiles';

describe('parseLessonVideoFileName', () => {
  const ok = (name: string) => {
    const r = parseLessonVideoFileName(name);
    assert.ok(r.ok, `${name}: ${!r.ok ? r.reason : ''}`);
    return r.file;
  };

  it('maps Level A Computer Skills, EVS and Maths files to NIOS codes and lessons', () => {
    assert.deepEqual(ok('LevelA_ComputerSkills_Ch1_Introduction_to_Computers.mp4'), {
      fileName: 'LevelA_ComputerSkills_Ch1_Introduction_to_Computers.mp4',
      stageCode: 'LEVEL_A', subjectCode: 'A104', lessonNumber: 1, audience: 'kid', title: 'Introduction to Computers',
    });
    const evs = ok('LevelA_EVS_Ch10_Transport_and_Communication_Child.mp4');
    assert.equal(evs.subjectCode, 'A102');
    assert.equal(evs.lessonNumber, 10);
    assert.equal(evs.title, 'Transport and Communication');
    const maths = ok('LevelA_Maths_Ch7_Shapes_Around_Us_Remotion.mp4');
    assert.equal(maths.subjectCode, 'A103');
    assert.equal(maths.title, 'Shapes Around Us');
  });

  it('marks parent videos and maps Level C subjects', () => {
    const p = ok('LevelC_Science_Ch2_Cells_Parent.mp4');
    assert.equal(p.subjectCode, 'C105');
    assert.equal(p.audience, 'parent');
    assert.equal(p.title, 'Cells');
    assert.equal(ok('LevelC_SocialScience_Ch1_Our_Earth.mp4').subjectCode, 'C102');
  });

  it('rejects unknown subjects, wrong levels, missing lessons and other names', () => {
    for (const name of [
      'LevelA_Physics_Ch1_Motion.mp4',
      'LevelC_EVS_Ch1_Family.mp4',
      'LevelA_Maths_Ch8_Extra.mp4',
      'LevelA_Maths_Ch0_Zero.mp4',
      'gs-math-remotion-source.zip',
      'random.mp4',
      'LevelA_Maths_Ch1_Remotion.mp4',
    ]) {
      assert.equal(parseLessonVideoFileName(name).ok, false, name);
    }
  });

  it('finds two files for the same lesson', () => {
    const files = ['LevelA_Maths_Ch1_Numbers_Child.mp4', 'LevelA_Maths_Ch1_Numbers_Remotion.mp4', 'LevelA_Maths_Ch2_Add.mp4'].map(
      (n) => (parseLessonVideoFileName(n) as { ok: true; file: ParsedLessonVideoFile }).file
    );
    const dups = findDuplicateLessons(files);
    assert.equal(dups.length, 1);
    assert.equal(dups[0].length, 2);
  });
});

describe('buildEmbedUrl', () => {
  it('signs links as SHA256(key + videoId + expires) and sets the expiry', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    const r = buildEmbedUrl({ libraryId: '839112', videoId: 'vid-1', tokenKey: 'secret', ttlSeconds: 3600, now });
    const expires = Math.floor(now.getTime() / 1000) + 3600;
    const url = new URL(r.embedUrl);
    assert.equal(url.origin + url.pathname, 'https://player.mediadelivery.net/embed/839112/vid-1');
    assert.equal(url.searchParams.get('expires'), String(expires));
    assert.equal(url.searchParams.get('token'), createHash('sha256').update(`secretvid-1${expires}`).digest('hex'));
    assert.equal(r.signed, true);
    assert.equal(r.expiresAt, new Date(expires * 1000).toISOString());
  });

  it('returns a plain link when no token key is configured', () => {
    const r = buildEmbedUrl({ libraryId: '839112', videoId: 'vid-1' });
    assert.equal(r.signed, false);
    assert.equal(new URL(r.embedUrl).searchParams.has('token'), false);
  });
});

describe('bunnyVideoState', () => {
  it('reports processing, finished and failed', () => {
    assert.equal(bunnyVideoState({ status: 3, encodeProgress: 40, availableResolutions: '240p' }), 'processing');
    assert.equal(bunnyVideoState({ status: 4, encodeProgress: 100, availableResolutions: '240p,360p,720p' }), 'finished');
    assert.equal(bunnyVideoState({ status: 5, encodeProgress: 10, availableResolutions: null }), 'failed');
  });
});

function mockQuery(result: { data: unknown; error: { code?: string; message?: string } | null }) {
  const filters: [string, unknown][] = [];
  mock.method(supabaseAdmin, 'from', (table: string) => {
    assert.equal(table, 'lesson_videos');
    const q: Record<string, unknown> = {};
    Object.assign(q, {
      select: () => q,
      eq: (col: string, val: unknown) => (filters.push([col, val]), q),
      order: () => q,
      maybeSingle: async () => result,
      then: (resolve: (v: unknown) => void) => resolve(result),
    });
    return q;
  });
  return filters;
}

describe('lesson video service', () => {
  afterEach(() => mock.restoreAll());

  it('lists only published videos of the level and language', async () => {
    const filters = mockQuery({
      data: [{ id: 'a', subject_code: 'A104', lesson_number: 1, language: 'hi', audience: 'kid', title: 'Introduction to Computers', duration_seconds: 396 }],
      error: null,
    });
    const res = await listLessonVideos({ stageCode: 'LEVEL_A', language: 'hi' });
    assert.deepEqual(filters, [['stage_code', 'LEVEL_A'], ['language', 'hi'], ['status', 'published']]);
    assert.deepEqual(res.videos[0], { id: 'a', subjectCode: 'A104', lessonNumber: 1, language: 'hi', audience: 'kid', title: 'Introduction to Computers', durationSeconds: 396 });
  });

  it('returns no videos before the table exists', async () => {
    mockQuery({ data: null, error: { code: 'PGRST205', message: 'missing' } });
    assert.deepEqual(await listLessonVideos({ stageCode: 'LEVEL_A', language: 'hi' }), { videos: [] });
  });

  it('gives a player link for a published video and 404 otherwise', async () => {
    mockQuery({ data: { id: 'a', title: 'Intro', provider: 'bunny', provider_library_id: '839112', provider_video_id: 'guid-1', status: 'published' }, error: null });
    const play = await getLessonVideoPlayback('a');
    assert.match(play.embedUrl, /^https:\/\/player\.mediadelivery\.net\/embed\/839112\/guid-1\?/);
    mock.restoreAll();
    mockQuery({ data: { id: 'a', title: 'Intro', provider: 'bunny', provider_library_id: '839112', provider_video_id: 'guid-1', status: 'processing' }, error: null });
    await assert.rejects(getLessonVideoPlayback('a'), (err: ApiError) => err.status === 404);
  });
});
