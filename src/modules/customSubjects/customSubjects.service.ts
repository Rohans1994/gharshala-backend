/**
 * Custom subject curricula: a parent's own subject gets a chapter plan for the child's age and NIOS
 * level (docs/plans/custom-subject-curriculum-plan.md).
 *
 * The plan is generated in the background and used right away (no approval step):
 *   generating → (outline saved) detailing → ready
 * When no AI answer is available a template plan is saved instead (source = template), so the
 * timetable always has chapters. Each subject can be regenerated twice; a template or failed plan
 * can be retried for free.
 */
import { assertKidOwnedByParent } from '../../lib/ownership';
import { logger } from '../../lib/logger';
import { supabaseAdmin } from '../../lib/supabase';
import { ApiError } from '../../utils/ApiError';
import { isAiConfigured, requestStructured } from '../lessons/lessons.ai';
import type { StageCode } from '../lessons/lessons.types';
import {
  applySafetyRules,
  buildDetailsPrompt,
  buildOutlinePrompt,
  chapterContentForTest,
  chapterCountFor,
  chapterSubTopics,
  chapterText,
  CURRICULUM_SYSTEM,
  customSubjectCode,
  DETAIL_BATCH_SIZE,
  DETAILS_GEMINI_SCHEMA,
  DETAILS_JSON_SCHEMA,
  isCompleteDetails,
  isCompleteOutline,
  MAX_REGENERATIONS,
  normaliseDetails,
  normaliseOutline,
  OUTLINE_GEMINI_SCHEMA,
  OUTLINE_JSON_SCHEMA,
  templateDetails,
  templateOutline,
  type ChapterDetails,
  type OutlineChapter,
} from './customSubjects.curriculum';
import type { EditChapterBody, EnsureSubjectBody, RegenerateBody } from './customSubjects.schemas';
import type { CustomChapterDto, CustomSubjectDto, GenerationInput } from './customSubjects.types';

const SUBJECTS = 'custom_subjects';
const CHAPTERS = 'custom_subject_chapters';
/** A plan still "in progress" after this long was interrupted (e.g. a server restart). */
export const STALE_AFTER_MS = 10 * 60 * 1000;

type Row = Record<string, unknown>;

const isMissingTable = (error: { code?: string }) =>
  error.code === '42P01' || error.code === 'PGRST205' || error.code === 'PGRST204' || error.code === '42703';
const unavailable = (error: unknown): never => {
  logger.error({ err: error }, 'custom_subjects is missing; apply migration 20261221000041_custom_subject_curriculum.sql');
  throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Custom subject plans are being set up. Please try again in a little while.');
};

const arr = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);

export function toChapterDto(r: Row): CustomChapterDto {
  const sp = r.session_plan as Row | null;
  const pj = r.project as Row | null;
  return {
    chapterNumber: Number(r.chapter_number),
    title: String(r.title ?? ''),
    summary: String(r.summary ?? ''),
    learningGoals: arr(r.learning_goals),
    keyIdeas: arr(r.key_ideas),
    kind: (['theory', 'skill', 'practical', 'project'].includes(String(r.kind)) ? r.kind : 'skill') as CustomChapterDto['kind'],
    sessionPlan:
      sp && typeof sp === 'object' && Object.keys(sp).length
        ? { learn: String(sp.learn ?? ''), practice: String(sp.practice ?? ''), revise: String(sp.revise ?? ''), explore: String(sp.explore ?? '') }
        : null,
    adultLed: r.adult_led === true,
    safetyNotes: String(r.safety_notes ?? ''),
    project:
      pj && typeof pj === 'object' && pj.title
        ? {
            title: String(pj.title),
            steps: arr(pj.steps),
            materials: arr(pj.materials),
            outcome: String(pj.outcome ?? ''),
            successChecklist: arr(pj.successChecklist),
          }
        : null,
    checkQuestions: arr(r.check_questions),
    editedByParent: r.edited_by_parent === true,
  };
}

const isStale = (r: Row) => Date.now() - new Date(String(r.generation_started_at)).getTime() > STALE_AFTER_MS;
const inProgress = (r: Row) => (r.status === 'generating' || r.status === 'detailing') && !isStale(r);

export function toSubjectDto(r: Row, chapters: Row[]): CustomSubjectDto {
  const used = Number(r.regenerations_used) || 0;
  return {
    id: String(r.id),
    kidId: String(r.kid_id),
    subjectCode: String(r.subject_code),
    name: String(r.name),
    stageCode: r.stage_code as StageCode,
    status: r.status as CustomSubjectDto['status'],
    source: r.source === 'template' ? 'template' : 'ai',
    chapterCount: Number(r.chapter_count) || chapters.length,
    regenerationsUsed: used,
    regenerationsLeft: Math.max(0, MAX_REGENERATIONS - used),
    inProgress: inProgress(r),
    chapters: chapters.map(toChapterDto).sort((a, b) => a.chapterNumber - b.chapterNumber),
    updatedAt: String(r.updated_at),
  };
}

async function loadChapters(subjectIds: string[]): Promise<Map<string, Row[]>> {
  const bySubject = new Map<string, Row[]>();
  if (subjectIds.length === 0) return bySubject;
  const { data, error } = await supabaseAdmin.from(CHAPTERS).select('*').in('custom_subject_id', subjectIds).order('chapter_number');
  if (error) throw ApiError.fromSupabase(error, 'Could not load the subject chapters.');
  for (const r of (data ?? []) as Row[]) {
    const id = String(r.custom_subject_id);
    bySubject.set(id, [...(bySubject.get(id) ?? []), r]);
  }
  return bySubject;
}

async function loadSubject(kidId: string, subjectId: string): Promise<Row> {
  const { data, error } = await supabaseAdmin.from(SUBJECTS).select('*').eq('id', subjectId).eq('kid_id', kidId).maybeSingle();
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load the subject plan.');
  }
  if (!data) throw ApiError.notFound('Subject plan not found.');
  return data as Row;
}

async function subjectDto(row: Row): Promise<CustomSubjectDto> {
  const chapters = await loadChapters([String(row.id)]);
  return toSubjectDto(row, chapters.get(String(row.id)) ?? []);
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------

/** The child's custom subjects with their chapters. Empty before the migration is applied. */
export async function listCustomSubjects(parentId: string, kidId: string): Promise<{ subjects: CustomSubjectDto[] }> {
  await assertKidOwnedByParent(kidId, parentId);
  const { data, error } = await supabaseAdmin.from(SUBJECTS).select('*').eq('kid_id', kidId).order('created_at');
  if (error) {
    if (isMissingTable(error)) {
      logger.warn({ err: error }, 'custom_subjects is missing; apply migration 20261221000041_custom_subject_curriculum.sql');
      return { subjects: [] };
    }
    throw ApiError.fromSupabase(error, 'Could not load custom subjects.');
  }
  const rows = (data ?? []) as Row[];
  const chapters = await loadChapters(rows.map((r) => String(r.id)));
  return { subjects: rows.map((r) => toSubjectDto(r, chapters.get(String(r.id)) ?? [])) };
}

// ---------------------------------------------------------------------------------------------
// Ensure / regenerate / edit
// ---------------------------------------------------------------------------------------------

function inputFrom(body: EnsureSubjectBody): GenerationInput {
  return {
    name: body.name,
    stageCode: body.stageCode,
    childAgeYears: body.childAgeYears ?? null,
    targetWeeks: body.targetWeeks,
    sessionsPerWeek: body.sessionsPerWeek,
    sessionMinutes: body.sessionMinutes ?? null,
    otherSubjects: body.otherSubjects ?? [],
    budgetBand: body.budgetBand ?? null,
  };
}

/**
 * Makes sure the subject has a plan: returns the stored one, or creates it and starts writing it.
 * An interrupted or failed plan is restarted (this does not use a regeneration).
 */
export async function ensureCustomSubject(parentId: string, kidId: string, body: EnsureSubjectBody): Promise<CustomSubjectDto> {
  await assertKidOwnedByParent(kidId, parentId);
  const code = customSubjectCode(body.name);
  const { data: existing, error } = await supabaseAdmin.from(SUBJECTS).select('*').eq('kid_id', kidId).eq('subject_code', code).maybeSingle();
  if (error) {
    if (isMissingTable(error)) unavailable(error);
    throw ApiError.fromSupabase(error, 'Could not load the subject plan.');
  }
  if (existing) {
    const row = existing as Row;
    const interrupted = (row.status === 'generating' || row.status === 'detailing') && isStale(row);
    if (row.status === 'failed' || interrupted) {
      return restartGeneration(row, (row.generation_input as GenerationInput) || inputFrom(body), false);
    }
    return subjectDto(row);
  }

  const input = inputFrom(body);
  const { data: created, error: insertError } = await supabaseAdmin
    .from(SUBJECTS)
    .insert({
      kid_id: kidId,
      parent_id: parentId,
      subject_code: code,
      name: body.name,
      stage_code: body.stageCode,
      child_age_years: body.childAgeYears ?? null,
      chapter_count: chapterCountFor(input.targetWeeks, input.sessionsPerWeek),
      status: 'generating',
      source: 'ai',
      generation_input: input,
      generation_started_at: new Date().toISOString(),
    })
    .select('*')
    .single();
  if (insertError) {
    if (isMissingTable(insertError)) unavailable(insertError);
    // Two tabs asked at once: return the row the other request created.
    if (insertError.code === '23505') {
      const { data: again } = await supabaseAdmin.from(SUBJECTS).select('*').eq('kid_id', kidId).eq('subject_code', code).maybeSingle();
      if (again) return subjectDto(again as Row);
    }
    throw ApiError.fromSupabase(insertError, 'Could not start the subject plan.');
  }
  startGeneration(String((created as Row).id), input);
  return toSubjectDto(created as Row, []);
}

/** Regenerates the whole plan (max 2 per subject; a template or failed plan is retried for free). */
export async function regenerateCustomSubject(
  parentId: string,
  kidId: string,
  subjectId: string,
  body: RegenerateBody
): Promise<CustomSubjectDto> {
  await assertKidOwnedByParent(kidId, parentId);
  const row = await loadSubject(kidId, subjectId);
  if (inProgress(row)) throw ApiError.conflict('This plan is still being written. Please wait a moment.');
  const free = row.source === 'template' || row.status === 'failed';
  const used = Number(row.regenerations_used) || 0;
  if (!free && used >= MAX_REGENERATIONS) {
    throw ApiError.conflict(`This subject's plan has already been regenerated ${MAX_REGENERATIONS} times.`);
  }
  const stored = (row.generation_input as GenerationInput) || ({} as GenerationInput);
  const input: GenerationInput = {
    ...stored,
    ...Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)),
    name: String(row.name),
  } as GenerationInput;
  return restartGeneration(row, input, !free);
}

async function restartGeneration(row: Row, input: GenerationInput, countsAsRegeneration: boolean): Promise<CustomSubjectDto> {
  const { data, error } = await supabaseAdmin
    .from(SUBJECTS)
    .update({
      status: 'generating',
      generation_input: input,
      stage_code: input.stageCode,
      child_age_years: input.childAgeYears ?? null,
      regenerations_used: (Number(row.regenerations_used) || 0) + (countsAsRegeneration ? 1 : 0),
      last_error: null,
      generation_started_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', String(row.id))
    .select('*')
    .single();
  if (error) throw ApiError.fromSupabase(error, 'Could not restart the subject plan.');
  startGeneration(String(row.id), input);
  // The old chapters stay in use until the new outline is saved.
  return subjectDto(data as Row);
}

/** Parent edit of one chapter (title, summary, goals, project). */
export async function editCustomChapter(
  parentId: string,
  kidId: string,
  subjectId: string,
  chapterNumber: number,
  body: EditChapterBody
): Promise<CustomSubjectDto> {
  await assertKidOwnedByParent(kidId, parentId);
  const row = await loadSubject(kidId, subjectId);
  const { data: chapter, error } = await supabaseAdmin
    .from(CHAPTERS)
    .select('*')
    .eq('custom_subject_id', subjectId)
    .eq('chapter_number', chapterNumber)
    .maybeSingle();
  if (error) throw ApiError.fromSupabase(error, 'Could not load the chapter.');
  if (!chapter) throw ApiError.notFound('Chapter not found.');

  const current = toChapterDto(chapter as Row);
  const patch: Row = { edited_by_parent: true, updated_at: new Date().toISOString() };
  if (body.title !== undefined) patch.title = body.title;
  if (body.summary !== undefined) patch.summary = body.summary;
  if (body.learningGoals !== undefined) patch.learning_goals = body.learningGoals;
  if (body.project) {
    const base = current.project ?? { title: '', steps: [], materials: [], outcome: '', successChecklist: [] };
    patch.project = { ...base, ...body.project };
  }
  // Safety rules still apply to what the parent wrote.
  const next = applySafetyRules(
    { adultLed: current.adultLed, safetyNotes: current.safetyNotes },
    chapterText({ ...current, ...(body.title ? { title: body.title } : {}), ...(body.summary ? { summary: body.summary } : {}), project: (patch.project as CustomChapterDto['project']) ?? current.project })
  );
  patch.adult_led = next.adultLed;
  patch.safety_notes = next.safetyNotes;

  const { error: updateError } = await supabaseAdmin.from(CHAPTERS).update(patch).eq('id', String((chapter as Row).id));
  if (updateError) throw ApiError.fromSupabase(updateError, 'Could not save the chapter.');
  return subjectDto(row);
}

// ---------------------------------------------------------------------------------------------
// Tests: chapter content
// ---------------------------------------------------------------------------------------------

/** The stored chapter a test is written for (questions come only from it); null when none. */
export async function customChapterForTest(
  kidId: string,
  subjectCode: string,
  lessonNumber: number
): Promise<{ content: string; subTopics: string[] } | null> {
  const { data: subject, error } = await supabaseAdmin
    .from(SUBJECTS)
    .select('id, name')
    .eq('kid_id', kidId)
    .eq('subject_code', subjectCode.trim().toUpperCase())
    .maybeSingle();
  if (error || !subject) return null;
  const { data: chapter } = await supabaseAdmin
    .from(CHAPTERS)
    .select('*')
    .eq('custom_subject_id', String((subject as Row).id))
    .eq('chapter_number', lessonNumber)
    .maybeSingle();
  if (!chapter) return null;
  const dto = toChapterDto(chapter as Row);
  return { content: chapterContentForTest(String((subject as Row).name), dto), subTopics: chapterSubTopics(dto) };
}

// ---------------------------------------------------------------------------------------------
// Background generation
// ---------------------------------------------------------------------------------------------

const running = new Set<string>();

function startGeneration(subjectId: string, input: GenerationInput): void {
  if (running.has(subjectId)) return;
  running.add(subjectId);
  void generateCurriculum(subjectId, input)
    .catch((err) => logger.error({ err, subjectId }, 'custom subject plan: generation crashed'))
    .finally(() => running.delete(subjectId));
}

async function updateSubject(subjectId: string, patch: Row): Promise<void> {
  const { error } = await supabaseAdmin.from(SUBJECTS).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', subjectId);
  if (error) throw ApiError.fromSupabase(error, 'Could not update the subject plan.');
}

function chapterRow(subjectId: string, c: OutlineChapter, d: ChapterDetails | null): Row {
  const safe = applySafetyRules(
    { adultLed: d?.adultLed ?? false, safetyNotes: d?.safetyNotes ?? '' },
    chapterText({ title: c.title, summary: c.summary, sessionPlan: d?.sessionPlan ?? null, project: d?.project ?? null, safetyNotes: '' } as CustomChapterDto)
  );
  return {
    custom_subject_id: subjectId,
    chapter_number: c.chapterNumber,
    title: c.title,
    summary: c.summary,
    learning_goals: c.learningGoals,
    key_ideas: c.keyIdeas,
    kind: c.kind,
    session_plan: d?.sessionPlan ?? {},
    adult_led: safe.adultLed,
    safety_notes: safe.safetyNotes,
    project: d?.project ?? null,
    check_questions: d?.checkQuestions ?? [],
    edited_by_parent: false,
    updated_at: new Date().toISOString(),
  };
}

/** Replaces the subject's chapters with a new outline. */
async function saveOutline(subjectId: string, outline: OutlineChapter[], details: Map<number, ChapterDetails> | null): Promise<void> {
  const { error: delError } = await supabaseAdmin.from(CHAPTERS).delete().eq('custom_subject_id', subjectId);
  if (delError) throw ApiError.fromSupabase(delError, 'Could not replace the chapters.');
  const { error } = await supabaseAdmin.from(CHAPTERS).insert(outline.map((c) => chapterRow(subjectId, c, details?.get(c.chapterNumber) ?? null)));
  if (error) throw ApiError.fromSupabase(error, 'Could not save the chapters.');
}

async function saveDetails(subjectId: string, outline: OutlineChapter[], details: Map<number, ChapterDetails>): Promise<void> {
  for (const c of outline) {
    const d = details.get(c.chapterNumber);
    if (!d) continue;
    const row = chapterRow(subjectId, c, d);
    const { error } = await supabaseAdmin
      .from(CHAPTERS)
      .update({
        session_plan: row.session_plan,
        adult_led: row.adult_led,
        safety_notes: row.safety_notes,
        project: row.project,
        check_questions: row.check_questions,
        updated_at: row.updated_at,
      })
      .eq('custom_subject_id', subjectId)
      .eq('chapter_number', c.chapterNumber);
    if (error) throw ApiError.fromSupabase(error, 'Could not save the chapter details.');
  }
}

/** Template plan (all details included) for when no AI answer is available. */
async function saveTemplatePlan(subjectId: string, input: GenerationInput, chapterCount: number, reason: string): Promise<void> {
  const outline = templateOutline(input.name, chapterCount);
  await saveOutline(subjectId, outline, new Map(outline.map((c) => [c.chapterNumber, templateDetails(input.name, c)])));
  await updateSubject(subjectId, { status: 'ready', source: 'template', provider: null, chapter_count: chapterCount, last_error: reason });
}

/** Outline (one AI call), then details in batches. Exported for tests. */
export async function generateCurriculum(subjectId: string, input: GenerationInput): Promise<void> {
  const chapterCount = chapterCountFor(input.targetWeeks, input.sessionsPerWeek);
  try {
    if (!isAiConfigured()) {
      await saveTemplatePlan(subjectId, input, chapterCount, 'No AI provider is configured.');
      return;
    }

    const outlineAnswer = await requestStructured({
      label: 'custom subject outline',
      system: CURRICULUM_SYSTEM,
      prompt: buildOutlinePrompt(input, chapterCount),
      maxOutputTokens: 8000,
      toolName: 'save_chapter_outline',
      toolDescription: `Save the outline: exactly ${chapterCount} chapters in teaching order.`,
      jsonSchema: OUTLINE_JSON_SCHEMA(chapterCount),
      geminiSchema: OUTLINE_GEMINI_SCHEMA(chapterCount),
      isComplete: isCompleteOutline(chapterCount),
    });
    const outline = outlineAnswer ? normaliseOutline(outlineAnswer.parsed, chapterCount) : null;
    if (!outlineAnswer || !outline) {
      logger.warn({ subjectId }, 'custom subject plan: no usable outline; saving the template plan');
      await saveTemplatePlan(subjectId, input, chapterCount, 'The AI did not return a usable outline.');
      return;
    }

    // The outline is usable straight away (timetable chapter titles); details follow.
    await saveOutline(subjectId, outline, null);
    await updateSubject(subjectId, { status: 'detailing', source: 'ai', provider: outlineAnswer.provider, chapter_count: chapterCount, last_error: null });

    let missing = 0;
    for (let i = 0; i < outline.length; i += DETAIL_BATCH_SIZE) {
      const batch = outline.slice(i, i + DETAIL_BATCH_SIZE);
      const answer = await requestStructured({
        label: 'custom subject details',
        system: CURRICULUM_SYSTEM,
        prompt: buildDetailsPrompt(input, outline, batch),
        maxOutputTokens: 8000,
        toolName: 'save_chapter_details',
        toolDescription: `Save the details of chapters ${batch.map((c) => c.chapterNumber).join(', ')}.`,
        jsonSchema: DETAILS_JSON_SCHEMA(batch.length),
        geminiSchema: DETAILS_GEMINI_SCHEMA(batch.length),
        isComplete: isCompleteDetails(batch),
      });
      let details = answer ? normaliseDetails(answer.parsed, batch) : null;
      if (!details) {
        // Keep the AI chapters; fill this batch's details from the template.
        missing += batch.length;
        details = new Map(batch.map((c) => [c.chapterNumber, templateDetails(input.name, c)]));
      }
      await saveDetails(subjectId, outline, details);
    }

    await updateSubject(subjectId, {
      status: 'ready',
      last_error: missing ? `${missing} chapter(s) use template details.` : null,
    });
  } catch (err) {
    logger.error({ err, subjectId }, 'custom subject plan: generation failed');
    try {
      const { count } = await supabaseAdmin.from(CHAPTERS).select('id', { count: 'exact', head: true }).eq('custom_subject_id', subjectId);
      if (!count) await saveTemplatePlan(subjectId, input, chapterCount, 'Generation failed.');
      else await updateSubject(subjectId, { status: 'ready', last_error: 'Generation stopped early.' });
    } catch (saveErr) {
      logger.error({ err: saveErr, subjectId }, 'custom subject plan: could not save a fallback');
      await supabaseAdmin.from(SUBJECTS).update({ status: 'failed', last_error: 'Generation failed.' }).eq('id', subjectId);
    }
  }
}
