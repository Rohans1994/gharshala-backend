/**
 * Lessons domain: AI-generated lesson tests (`public.lesson_tests`), kid test attempts
 * (`public.kid_test_attempts`), chapter completion progress (`public.kid_lesson_progress`)
 * and the per-kid active timetable week.
 *
 * Authorisation model
 * -------------------
 * - `lesson_tests` rows carry `parent_id` and `kid_id` (and the `test_key` is kid-scoped), so
 *   question papers are treated as FAMILY-PRIVATE (they contain the answer key). A parent may
 *   read/update/delete a test only when its `kid_id` belongs to them, or (kid-less legacy rows)
 *   when `parent_id` equals the caller. New tests always require an owned `kidId`.
 * - Attempts and progress are always scoped by an owned `kid_id` (`assertKidOwnedByParent`).
 * - Attempt grading is done here from the stored test (never from a client-supplied answer key).
 */
import { assertKidOwnedByParent } from '../../lib/ownership';
import { isValidUuid, supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { logger } from '../../lib/logger';
import { evaluateWrittenAnswersWithAi, generateLessonTestWithAi } from './lessons.ai';
import { findLessonContext, lessonContextForPrompt, lessonSubTopics } from './lessonContext';
import { customChapterForTest } from '../customSubjects/customSubjects.service';
import {
  buildChapterCompletionKey,
  buildDeterministicLessonTestPaper,
  buildLessonTestKey,
  evaluateTestAttemptDeterministically,
  mergeAiWrittenEvaluation,
} from './lessons.engine';
import { mapKidAttemptRow, mapLessonTestRow, mapProgressRow } from './lessons.mappers';
import type {
  ActiveWeekBody,
  CreateAttemptBody,
  CreateTestBody,
  DeleteLessonTestsQuery,
  DeleteProgressQuery,
  ListTestsQuery,
  UpsertProgressBody,
} from './lessons.schemas';
import type { CompletedChapterDto, KidTestAttemptDto, LessonTestDto, StageCode } from './lessons.types';

type Row = Record<string, unknown>;

const upper = (s: string) => s.trim().toUpperCase();
/** Matches both the as-entered and upper-cased subject code (rows were historically saved both ways). */
const subjectCodeVariants = (code: string) => Array.from(new Set([code.trim(), upper(code)]));

// ---------------------------------------------------------------------------
// Ownership helpers
// ---------------------------------------------------------------------------

async function isKidOwnedBy(kidId: string, parentId: string): Promise<boolean> {
  if (!isValidUuid(kidId)) return false;
  const { data, error } = await supabaseAdmin
    .from('kids')
    .select('id')
    .eq('id', kidId)
    .eq('parent_id', parentId)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not verify child profile.');
  return Boolean(data);
}

/** A row is accessible when its kid belongs to the parent, or (kid-less rows) it was created by them. */
async function canAccessFamilyRow(row: Row, parentId: string): Promise<boolean> {
  if (row.kid_id) {
    if (await isKidOwnedBy(String(row.kid_id), parentId)) return true;
  }
  return !row.kid_id && row.parent_id !== null && String(row.parent_id) === parentId;
}

async function loadOwnedTestRow(testId: string, parentId: string): Promise<Row> {
  const { data, error } = await supabaseAdmin.from('lesson_tests').select('*').eq('id', testId).maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load the test.');
  if (!data || !(await canAccessFamilyRow(data, parentId))) {
    throw ApiError.notFound('Test not found.');
  }
  return data;
}

// ---------------------------------------------------------------------------
// Lesson tests
// ---------------------------------------------------------------------------

export async function listLessonTests(parentId: string, query: ListTestsQuery): Promise<LessonTestDto[]> {
  let q = supabaseAdmin.from('lesson_tests').select('*').eq('stage_code', query.stageCode);
  if (query.kidId) {
    await assertKidOwnedByParent(query.kidId, parentId);
    q = q.eq('kid_id', query.kidId);
  } else {
    q = q.eq('parent_id', parentId);
  }
  const { data, error } = await q
    .order('subject_code', { ascending: true })
    .order('lesson_number', { ascending: true })
    .order('set_number', { ascending: true });
  if (error) throw ApiError.fromSupabase(error, 'Could not load lesson tests.');
  return (data ?? []).map(mapLessonTestRow);
}

export async function getLessonTest(parentId: string, testId: string): Promise<LessonTestDto> {
  return mapLessonTestRow(await loadOwnedTestRow(testId, parentId));
}

export async function updateLessonTestDuration(
  parentId: string,
  testId: string,
  durationMinutes: number
): Promise<LessonTestDto> {
  await loadOwnedTestRow(testId, parentId);
  const { data, error } = await supabaseAdmin
    .from('lesson_tests')
    .update({ duration_minutes: durationMinutes, updated_at: new Date().toISOString() })
    .eq('id', testId)
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not update the test timer.');
  return mapLessonTestRow(data);
}

/**
 * Create-or-fetch (faithful to the original client logic):
 * - `forceNewSet=false` reuses Set #1 (or `targetSetNumber`, else the latest set), updating its timer if changed.
 * - Otherwise generates the next set number with AI (Claude or Gemini; falls back to the deterministic engine),
 *   excluding previous question stems, and upserts it by `test_key`.
 */
export async function createOrFetchLessonTest(parentId: string, body: CreateTestBody): Promise<LessonTestDto> {
  await assertKidOwnedByParent(body.kidId, parentId);

  const { data: existingRows, error: existingError } = await supabaseAdmin
    .from('lesson_tests')
    .select('*')
    .eq('stage_code', body.stageCode)
    .eq('kid_id', body.kidId)
    .eq('lesson_number', body.lessonNumber);
  if (existingError) throw ApiError.fromSupabase(existingError, 'Could not load existing question sets.');

  const subjectUpper = upper(body.subjectCode);
  const matchingSets = (existingRows ?? [])
    .map(mapLessonTestRow)
    .filter((t) => upper(t.subjectCode) === subjectUpper)
    .sort((a, b) => a.setNumber - b.setNumber);

  if (!body.forceNewSet && matchingSets.length > 0) {
    const requested =
      typeof body.targetSetNumber === 'number'
        ? matchingSets.find((s) => s.setNumber === body.targetSetNumber) ?? matchingSets[matchingSets.length - 1]
        : matchingSets[0];
    if (requested.durationMinutes !== body.durationMinutes) {
      return updateLessonTestDuration(parentId, requested.id, body.durationMinutes);
    }
    return requested;
  }

  const nextSetNumber = matchingSets.length > 0 ? Math.max(...matchingSets.map((s) => s.setNumber)) + 1 : 1;
  const excludedQuestionStems = matchingSets.flatMap((s) => s.mcqQuestions.slice(0, 8).map((q) => q.question));

  const paperParams = {
    stageCode: body.stageCode,
    subjectCode: body.subjectCode,
    subjectName: body.subjectName,
    lessonNumber: body.lessonNumber,
    lessonTitle: body.lessonTitle,
    setNumber: nextSetNumber,
  };
  // The lesson's text from the NIOS book (or, for a parent's own subject, the stored chapter plan),
  // so questions match what the child studied.
  const context = findLessonContext(body.subjectCode, body.lessonNumber, body.lessonTitle);
  const customChapter = !context && /^CUSTOM-/i.test(body.subjectCode)
    ? await customChapterForTest(body.kidId, body.subjectCode, body.lessonNumber)
    : null;
  const aiPaper = await generateLessonTestWithAi({
    ...paperParams,
    excludedQuestionStems,
    lessonContent: context ? lessonContextForPrompt(context) : customChapter?.content,
    // Marathi (A111 / B111 / C111, Balbharati-based): questions in Marathi.
    lessonLanguage: context?.language ?? (/^[ABC]111$/i.test(body.subjectCode.trim()) ? 'mr' : undefined),
    lessonContentSource: customChapter ? 'custom_chapter' : 'nios_book',
  });
  const paper =
    aiPaper ??
    buildDeterministicLessonTestPaper({
      ...paperParams,
      lessonSubTopics: context ? lessonSubTopics(context) : customChapter?.subTopics,
    });
  if (!context && !customChapter) logger.info({ subjectCode: body.subjectCode, lessonNumber: body.lessonNumber }, 'lesson test: no NIOS lesson content, generated from the lesson title');

  const nowIso = new Date().toISOString();
  const testKey = buildLessonTestKey(body.stageCode, body.subjectCode, body.lessonNumber, nextSetNumber, body.kidId);

  const { data, error } = await supabaseAdmin
    .from('lesson_tests')
    .upsert(
      {
        test_key: testKey,
        parent_id: parentId,
        kid_id: body.kidId,
        stage_code: body.stageCode,
        subject_code: body.subjectCode,
        subject_name: body.subjectName,
        lesson_number: body.lessonNumber,
        lesson_title: body.lessonTitle,
        set_number: nextSetNumber,
        duration_minutes: body.durationMinutes,
        total_marks: 40,
        status: 'ready',
        mcq_questions: paper.mcqQuestions,
        written_questions: paper.writtenQuestions,
        generation_source: aiPaper ? `${aiPaper.provider}_ai` : 'nios_curriculum_engine',
        updated_at: nowIso,
      },
      { onConflict: 'test_key' }
    )
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not save the generated test.');

  await refreshProgressMetricsIfCompleted(body.kidId, body.stageCode, body.subjectCode, body.lessonNumber);
  return mapLessonTestRow(data);
}

export async function deleteLessonTest(parentId: string, testId: string): Promise<void> {
  const row = await loadOwnedTestRow(testId, parentId);
  const { error } = await supabaseAdmin.from('lesson_tests').delete().eq('id', testId);
  if (error) throw ApiError.fromSupabase(error, 'Could not delete the question set.');
  if (row.kid_id) {
    const t = mapLessonTestRow(row);
    await refreshProgressMetricsIfCompleted(String(row.kid_id), t.stageCode, t.subjectCode, t.lessonNumber);
  }
}

/** Deletes every question set of a subject+lesson for the caller's kid (or the caller's kid-less sets). */
export async function deleteLessonTestsForLesson(parentId: string, query: DeleteLessonTestsQuery): Promise<void> {
  let q = supabaseAdmin
    .from('lesson_tests')
    .delete()
    .eq('stage_code', query.stageCode)
    .in('subject_code', subjectCodeVariants(query.subjectCode))
    .eq('lesson_number', query.lessonNumber);
  if (query.kidId) {
    await assertKidOwnedByParent(query.kidId, parentId);
    q = q.eq('kid_id', query.kidId);
  } else {
    q = q.eq('parent_id', parentId);
  }
  const { error } = await q;
  if (error) throw ApiError.fromSupabase(error, 'Could not delete the question sets.');
  if (query.kidId) {
    await refreshProgressMetricsIfCompleted(query.kidId, query.stageCode, query.subjectCode, query.lessonNumber);
  }
}

// ---------------------------------------------------------------------------
// Kid test attempts
// ---------------------------------------------------------------------------

export async function listKidTestAttempts(parentId: string, kidId: string): Promise<KidTestAttemptDto[]> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from('kid_test_attempts')
    .select('*')
    .eq('kid_id', kidId)
    .order('created_at', { ascending: false });
  if (error) throw ApiError.fromSupabase(error, 'Could not load test attempts.');
  return (data ?? []).map(mapKidAttemptRow);
}

/** Grades a submitted test against the STORED answer key (AI for written answers) and saves it. */
export async function evaluateAndSaveAttempt(
  parentId: string,
  kidId: string,
  body: CreateAttemptBody
): Promise<KidTestAttemptDto> {
  await assertKidOwnedByParent(kidId, parentId);
  const testRow = await loadOwnedTestRow(body.testId, parentId);
  if (testRow.kid_id && String(testRow.kid_id) !== kidId) {
    throw ApiError.badRequest('This test was created for a different child.');
  }
  const test = mapLessonTestRow(testRow);

  const { data: previousRows, error: prevError } = await supabaseAdmin
    .from('kid_test_attempts')
    .select('attempt_number, subject_code')
    .eq('kid_id', kidId)
    .eq('lesson_number', test.lessonNumber);
  if (prevError) throw ApiError.fromSupabase(prevError, 'Could not load previous attempts.');
  const previousForLesson = (previousRows ?? []).filter(
    (r) => upper(String(r.subject_code ?? '')) === upper(test.subjectCode)
  );
  const nextAttemptNumber =
    previousForLesson.length > 0 ? Math.max(...previousForLesson.map((r) => Number(r.attempt_number) || 1)) + 1 : 1;

  let evaluation = evaluateTestAttemptDeterministically({
    test,
    selectedMcqOptions: body.selectedMcqOptions,
    writtenResponses: body.writtenResponses,
  });
  const hasAnyWrittenText = Object.values(body.writtenResponses).some((t) => t && t.trim().length > 0);
  if (hasAnyWrittenText) {
    const ai = await evaluateWrittenAnswersWithAi({
      stageCode: test.stageCode,
      subjectName: test.subjectName,
      lessonTitle: test.lessonTitle,
      writtenQuestions: test.writtenQuestions,
      writtenResponses: body.writtenResponses,
    });
    if (ai) evaluation = mergeAiWrittenEvaluation(evaluation, test.lessonTitle, ai);
  }

  const nowIso = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from('kid_test_attempts')
    .insert({
      test_id: test.id,
      kid_id: kidId,
      parent_id: parentId,
      stage_code: test.stageCode,
      subject_code: test.subjectCode,
      subject_name: test.subjectName,
      lesson_number: test.lessonNumber,
      lesson_title: test.lessonTitle,
      set_number: test.setNumber,
      attempt_number: nextAttemptNumber,
      retest_mode: nextAttemptNumber === 1 ? 'initial' : body.retestMode,
      duration_minutes: body.durationMinutes ?? test.durationMinutes,
      started_at: new Date(body.startedAt).toISOString(),
      completed_at: nowIso,
      time_spent_seconds: Math.max(1, Math.round(body.timeSpentSeconds)),
      ended_by: body.endedBy,
      mcq_answers: evaluation.mcqAnswers,
      written_answers: evaluation.writtenAnswers,
      mcq_score: evaluation.mcqScore,
      written_score: evaluation.writtenScore,
      total_score: evaluation.totalScore,
      max_score: evaluation.maxScore,
      percentage: evaluation.percentage,
      grade: evaluation.grade,
      overall_feedback: evaluation.overallFeedback,
      created_at: nowIso,
    })
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not save the test attempt.');

  const { error: statusError } = await supabaseAdmin
    .from('lesson_tests')
    .update({ status: 'completed', updated_at: nowIso })
    .eq('id', test.id);
  if (statusError) throw ApiError.fromSupabase(statusError, 'Could not update the test status.');

  await refreshProgressMetricsIfCompleted(kidId, test.stageCode, test.subjectCode, test.lessonNumber);
  return mapKidAttemptRow(data);
}

export async function deleteKidTestAttempt(parentId: string, attemptId: string): Promise<void> {
  const { data: row, error } = await supabaseAdmin
    .from('kid_test_attempts')
    .select('*')
    .eq('id', attemptId)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load the attempt.');
  if (!row || !(await canAccessFamilyRow(row, parentId))) throw ApiError.notFound('Attempt not found.');

  const { error: delError } = await supabaseAdmin.from('kid_test_attempts').delete().eq('id', attemptId);
  if (delError) throw ApiError.fromSupabase(delError, 'Could not delete the attempt.');

  if (row.kid_id) {
    const a = mapKidAttemptRow(row);
    await refreshProgressMetricsIfCompleted(String(row.kid_id), a.stageCode, a.subjectCode, a.lessonNumber);
  }
}

// ---------------------------------------------------------------------------
// Chapter completion progress
// ---------------------------------------------------------------------------

async function computeProgressMetrics(kidId: string, stageCode: StageCode, subjectCode: string, lessonNumber: number) {
  const subjectUpper = upper(subjectCode);
  const [testsRes, attemptsRes] = await Promise.all([
    supabaseAdmin
      .from('lesson_tests')
      .select('id, subject_code')
      .eq('kid_id', kidId)
      .eq('stage_code', stageCode)
      .eq('lesson_number', lessonNumber),
    supabaseAdmin
      .from('kid_test_attempts')
      .select('*')
      .eq('kid_id', kidId)
      .eq('lesson_number', lessonNumber),
  ]);
  if (testsRes.error) throw ApiError.fromSupabase(testsRes.error, 'Could not load lesson tests.');
  if (attemptsRes.error) throw ApiError.fromSupabase(attemptsRes.error, 'Could not load test attempts.');

  const tests = (testsRes.data ?? []).filter((t) => upper(String(t.subject_code ?? '')) === subjectUpper);
  const attempts = (attemptsRes.data ?? [])
    .map(mapKidAttemptRow)
    .filter((a) => upper(a.subjectCode) === subjectUpper);

  const best = attempts.length > 0 ? [...attempts].sort((a, b) => b.totalScore - a.totalScore)[0] : null;
  const latest =
    attempts.length > 0
      ? [...attempts].sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime())[0]
      : null;

  return {
    test_created: tests.length > 0,
    test_sets_count: tests.length,
    attempts_count: attempts.length,
    best_mcq_score: best ? best.mcqScore : 0,
    best_written_score: best ? best.writtenScore : 0,
    best_total_score: best ? best.totalScore : 0,
    max_score: best ? best.maxScore : 40,
    best_percentage: best ? best.percentage : 0,
    best_grade: best ? best.grade : '-',
    latest_attempt_at: latest ? latest.completedAt : null,
  };
}

/** Keeps report-card metrics fresh for chapters already marked complete. */
async function refreshProgressMetricsIfCompleted(
  kidId: string,
  stageCode: StageCode,
  subjectCode: string,
  lessonNumber: number
): Promise<void> {
  const progressKey = buildChapterCompletionKey(kidId, stageCode, subjectCode, lessonNumber);
  const { data, error } = await supabaseAdmin
    .from('kid_lesson_progress')
    .select('id, is_completed')
    .eq('progress_key', progressKey)
    .eq('kid_id', kidId)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load lesson progress.');
  if (!data?.is_completed) return;

  const metrics = await computeProgressMetrics(kidId, stageCode, subjectCode, lessonNumber);
  const { error: updError } = await supabaseAdmin
    .from('kid_lesson_progress')
    .update({ ...metrics, updated_at: new Date().toISOString() })
    .eq('id', data.id);
  if (updError) throw ApiError.fromSupabase(updError, 'Could not update lesson progress.');
}

/** Returns the completed chapters of a kid for a stage; prunes legacy `is_completed=false` rows. */
export async function listKidLessonProgress(
  parentId: string,
  kidId: string,
  stageCode: StageCode
): Promise<CompletedChapterDto[]> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from('kid_lesson_progress')
    .select('*')
    .eq('kid_id', kidId)
    .eq('stage_code', stageCode);
  if (error) throw ApiError.fromSupabase(error, 'Could not load lesson progress.');

  const rows = data ?? [];
  const uncompletedIds = rows.filter((r) => !r.is_completed && r.id).map((r) => String(r.id));
  if (uncompletedIds.length > 0) {
    const { error: cleanupError } = await supabaseAdmin
      .from('kid_lesson_progress')
      .delete()
      .eq('kid_id', kidId)
      .in('id', uncompletedIds);
    if (cleanupError) throw ApiError.fromSupabase(cleanupError, 'Could not clean up lesson progress.');
  }

  return rows.filter((r) => r.is_completed).map((r) => mapProgressRow(r, kidId));
}

export async function deleteKidLessonProgress(
  parentId: string,
  kidId: string,
  query: DeleteProgressQuery
): Promise<void> {
  await assertKidOwnedByParent(kidId, parentId);
  const progressKey = buildChapterCompletionKey(kidId, query.stageCode, query.subjectCode, query.lessonNumber);

  const { error: keyError } = await supabaseAdmin
    .from('kid_lesson_progress')
    .delete()
    .eq('kid_id', kidId)
    .eq('progress_key', progressKey);
  if (keyError) throw ApiError.fromSupabase(keyError, 'Could not delete lesson progress.');

  // Also remove any duplicate/legacy row for the same chapter.
  const { error } = await supabaseAdmin
    .from('kid_lesson_progress')
    .delete()
    .eq('kid_id', kidId)
    .eq('stage_code', query.stageCode)
    .in('subject_code', subjectCodeVariants(query.subjectCode))
    .eq('lesson_number', query.lessonNumber);
  if (error) throw ApiError.fromSupabase(error, 'Could not delete lesson progress.');
}

/** Marks a chapter complete (with fresh report-card metrics) or deletes it when `isCompleted=false`. */
export async function upsertKidLessonProgress(
  parentId: string,
  kidId: string,
  body: UpsertProgressBody
): Promise<CompletedChapterDto | null> {
  await assertKidOwnedByParent(kidId, parentId);
  const subjectUpper = upper(body.subjectCode);

  if (!body.isCompleted) {
    await deleteKidLessonProgress(parentId, kidId, {
      stageCode: body.stageCode,
      subjectCode: subjectUpper,
      lessonNumber: body.lessonNumber,
    });
    return null;
  }

  const progressKey = buildChapterCompletionKey(kidId, body.stageCode, subjectUpper, body.lessonNumber);
  const { data: existing, error: existingError } = await supabaseAdmin
    .from('kid_lesson_progress')
    .select('completed_at, is_completed')
    .eq('progress_key', progressKey)
    .eq('kid_id', kidId)
    .maybeSingle();
  if (existingError) throw ApiError.fromSupabase(existingError, 'Could not load lesson progress.');

  const completedAt = body.completedAt
    ? new Date(body.completedAt).toISOString()
    : existing?.is_completed && existing.completed_at
      ? String(existing.completed_at)
      : new Date().toISOString();

  const metrics = await computeProgressMetrics(kidId, body.stageCode, subjectUpper, body.lessonNumber);
  const { data, error } = await supabaseAdmin
    .from('kid_lesson_progress')
    .upsert(
      {
        progress_key: progressKey,
        kid_id: kidId,
        parent_id: parentId,
        stage_code: body.stageCode,
        subject_code: subjectUpper,
        subject_name: body.subjectName,
        lesson_number: body.lessonNumber,
        lesson_title: body.lessonTitle,
        is_completed: true,
        completed_at: completedAt,
        ...metrics,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'progress_key' }
    )
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not save lesson progress.');
  return mapProgressRow(data, kidId);
}

// ---------------------------------------------------------------------------
// Active weekend-rotation week
// ---------------------------------------------------------------------------

export async function setKidActiveWeekNumber(
  parentId: string,
  kidId: string,
  body: ActiveWeekBody
): Promise<{ kidId: string; weekNumber: number }> {
  await assertKidOwnedByParent(kidId, parentId);
  const nowIso = new Date().toISOString();

  const { error: ttError } = await supabaseAdmin
    .from('timetable')
    .update({ active_week_number: body.weekNumber, updated_at: nowIso })
    .eq('kid_id', kidId);
  if (ttError) throw ApiError.fromSupabase(ttError, 'Could not save the active week.');

  const { error: kidError } = await supabaseAdmin
    .from('kids')
    .update({ active_week_number: body.weekNumber })
    .eq('id', kidId)
    .eq('parent_id', parentId);
  if (kidError) throw ApiError.fromSupabase(kidError, 'Could not save the active week.');

  return { kidId, weekNumber: body.weekNumber };
}

// ---------------------------------------------------------------------------
// Missed study days (Timetable tab → "Missed a day?")
// ---------------------------------------------------------------------------

export interface MissedDayDto {
  weekNumber: number;
  day: 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri';
  choice: 'weekend' | 'next_week';
  createdAt: string;
}

const MISSED_DAYS_TABLE = 'kid_missed_days';
const isMissingTable = (error: { code?: string }) =>
  error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42703';
const missedDaysUnavailable = (error: unknown): never => {
  logger.error({ err: error }, 'kid_missed_days is missing; apply migration 20261220000040_kid_missed_days.sql');
  throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Missed days can be saved very soon. Please try again in a little while.');
};
const toMissedDayDto = (r: Record<string, unknown>): MissedDayDto => ({
  weekNumber: Number(r.week_number),
  day: r.day as MissedDayDto['day'],
  choice: r.choice === 'weekend' ? 'weekend' : 'next_week',
  createdAt: String(r.created_at),
});

/** The child's missed days, oldest plan week first. Empty before the migration is applied. */
export async function listKidMissedDays(parentId: string, kidId: string): Promise<{ missedDays: MissedDayDto[] }> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin
    .from(MISSED_DAYS_TABLE)
    .select('week_number, day, choice, created_at')
    .eq('kid_id', kidId)
    .order('week_number')
    .order('created_at');
  if (error) {
    if (isMissingTable(error)) {
      logger.warn({ err: error }, 'kid_missed_days is missing; apply migration 20261220000040_kid_missed_days.sql');
      return { missedDays: [] };
    }
    throw ApiError.fromSupabase(error, 'Could not load missed days.');
  }
  return { missedDays: (data ?? []).map((r) => toMissedDayDto(r as Record<string, unknown>)) };
}

/** Marks (or re-marks) a weekday of a plan week as missed, with where its lessons go. */
export async function saveKidMissedDay(
  parentId: string,
  kidId: string,
  body: { weekNumber: number; day: MissedDayDto['day']; choice: MissedDayDto['choice'] }
): Promise<{ missedDays: MissedDayDto[] }> {
  await assertKidOwnedByParent(kidId, parentId);
  const { error } = await supabaseAdmin.from(MISSED_DAYS_TABLE).upsert(
    {
      kid_id: kidId,
      parent_id: parentId,
      week_number: body.weekNumber,
      day: body.day,
      choice: body.choice,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'kid_id,week_number,day' }
  );
  if (error) {
    if (isMissingTable(error)) missedDaysUnavailable(error);
    throw ApiError.fromSupabase(error, 'Could not save the missed day.');
  }
  return listKidMissedDays(parentId, kidId);
}

/** Undo: removes a missed day, restoring the original plan for it. */
export async function deleteKidMissedDay(
  parentId: string,
  kidId: string,
  weekNumber: number,
  day: MissedDayDto['day']
): Promise<{ missedDays: MissedDayDto[] }> {
  await assertKidOwnedByParent(kidId, parentId);
  const { error } = await supabaseAdmin
    .from(MISSED_DAYS_TABLE)
    .delete()
    .eq('kid_id', kidId)
    .eq('week_number', weekNumber)
    .eq('day', day);
  if (error) {
    if (isMissingTable(error)) missedDaysUnavailable(error);
    throw ApiError.fromSupabase(error, 'Could not undo the missed day.');
  }
  return listKidMissedDays(parentId, kidId);
}
