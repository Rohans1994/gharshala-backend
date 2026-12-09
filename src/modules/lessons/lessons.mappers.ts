import type {
  CompletedChapterDto,
  KidMcqAnswerItem,
  KidTestAttemptDto,
  KidWrittenAnswerItem,
  LessonMcqQuestion,
  LessonTestDto,
  LessonWrittenQuestion,
  StageCode,
} from './lessons.types';
import { STAGE_CODES } from './lessons.types';

type Row = Record<string, unknown>;

const str = (v: unknown, fallback = ''): string => (v === null || v === undefined ? fallback : String(v));
const num = (v: unknown, fallback: number): number => {
  const n = Number(v);
  return Number.isFinite(n) && v !== null && v !== '' ? n : fallback;
};
const optStr = (v: unknown): string | undefined => (v ? String(v) : undefined);
const stage = (v: unknown, fallback: StageCode = 'LEVEL_B'): StageCode =>
  (STAGE_CODES as readonly string[]).includes(String(v)) ? (v as StageCode) : fallback;
const nowIso = () => new Date().toISOString();

export function mapLessonTestRow(row: Row): LessonTestDto {
  return {
    id: str(row.id),
    testKey: str(row.test_key),
    parentId: optStr(row.parent_id),
    kidId: optStr(row.kid_id),
    stageCode: stage(row.stage_code),
    subjectCode: str(row.subject_code),
    subjectName: str(row.subject_name),
    lessonNumber: num(row.lesson_number, 1) || 1,
    lessonTitle: str(row.lesson_title),
    setNumber: num(row.set_number, 1) || 1,
    durationMinutes: num(row.duration_minutes, 30) || 30,
    totalMarks: num(row.total_marks, 40) || 40,
    status: row.status === 'in_progress' || row.status === 'completed' ? row.status : 'ready',
    mcqQuestions: Array.isArray(row.mcq_questions) ? (row.mcq_questions as LessonMcqQuestion[]) : [],
    writtenQuestions: Array.isArray(row.written_questions) ? (row.written_questions as LessonWrittenQuestion[]) : [],
    generationSource:
      row.generation_source === 'claude_ai' || row.generation_source === 'gemini_ai'
        ? row.generation_source
        : 'nios_curriculum_engine',
    savedInDatabase: true,
    createdAt: str(row.created_at, nowIso()),
    updatedAt: str(row.updated_at, nowIso()),
  };
}

export function mapKidAttemptRow(row: Row): KidTestAttemptDto {
  return {
    id: str(row.id),
    testId: str(row.test_id),
    kidId: str(row.kid_id),
    parentId: optStr(row.parent_id),
    stageCode: stage(row.stage_code),
    subjectCode: str(row.subject_code),
    subjectName: str(row.subject_name),
    lessonNumber: num(row.lesson_number, 1) || 1,
    lessonTitle: str(row.lesson_title),
    setNumber: num(row.set_number, 1) || 1,
    attemptNumber: num(row.attempt_number, 1) || 1,
    retestMode: row.retest_mode === 'same_set' || row.retest_mode === 'new_set' ? row.retest_mode : 'initial',
    durationMinutes: num(row.duration_minutes, 30) || 30,
    startedAt: str(row.started_at, nowIso()),
    completedAt: str(row.completed_at, nowIso()),
    timeSpentSeconds: num(row.time_spent_seconds, 0),
    endedBy: row.ended_by === 'parent_ended' || row.ended_by === 'timer_expired' ? row.ended_by : 'kid_submitted',
    mcqAnswers: Array.isArray(row.mcq_answers) ? (row.mcq_answers as KidMcqAnswerItem[]) : [],
    writtenAnswers: Array.isArray(row.written_answers) ? (row.written_answers as KidWrittenAnswerItem[]) : [],
    mcqScore: num(row.mcq_score, 0),
    writtenScore: num(row.written_score, 0),
    totalScore: num(row.total_score, 0),
    maxScore: num(row.max_score, 40) || 40,
    percentage: num(row.percentage, 0),
    grade: str(row.grade, 'B') || 'B',
    overallFeedback: str(row.overall_feedback),
    createdAt: str(row.created_at, nowIso()),
  };
}

export function mapProgressRow(row: Row, kidId: string): CompletedChapterDto {
  const subjectCode = str(row.subject_code).toUpperCase();
  const lessonNumber = num(row.lesson_number, 1) || 1;
  const stageCode = stage(row.stage_code);
  return {
    chapterKey: str(row.progress_key) || `${kidId}::${stageCode}::${subjectCode}::L${lessonNumber}`,
    kidId,
    parentId: optStr(row.parent_id),
    stageCode,
    subjectCode,
    subjectName: str(row.subject_name),
    lessonNumber,
    lessonTitle: str(row.lesson_title),
    completed: Boolean(row.is_completed),
    completedAt: str(row.completed_at || row.updated_at, nowIso()),
    savedInDatabase: true,
  };
}
