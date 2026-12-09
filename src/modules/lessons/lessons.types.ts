/**
 * API DTOs for the lessons module. Shapes mirror the UI types in
 * `gharshala-ui/src/engine/lessonTestEngine.ts` (LessonTestRecord, KidTestAttemptRecord)
 * and `CompletedChapterRecord`, but are declared independently (no UI imports).
 */
export const STAGE_CODES = ['LEVEL_A', 'LEVEL_B', 'LEVEL_C', 'SECONDARY_10'] as const;
export type StageCode = (typeof STAGE_CODES)[number];

export type RetestMode = 'initial' | 'same_set' | 'new_set';
export type TestEndedBy = 'kid_submitted' | 'parent_ended' | 'timer_expired';

export interface LessonMcqQuestion {
  id: string;
  questionNumber: number;
  question: string;
  options: [string, string, string, string];
  correctOptionIndex: number;
  explanation: string;
  marks: number;
}

export interface LessonWrittenQuestion {
  id: string;
  questionNumber: number;
  prompt: string;
  hintOrGuideline: string;
  modelAnswer: string;
  expectedKeywords: string[];
  maxMarks: number;
}

export interface LessonTestDto {
  id: string;
  testKey: string;
  parentId?: string;
  kidId?: string;
  stageCode: StageCode;
  subjectCode: string;
  subjectName: string;
  lessonNumber: number;
  lessonTitle: string;
  setNumber: number;
  durationMinutes: number;
  totalMarks: number;
  status: 'ready' | 'in_progress' | 'completed';
  mcqQuestions: LessonMcqQuestion[];
  writtenQuestions: LessonWrittenQuestion[];
  generationSource: 'claude_ai' | 'gemini_ai' | 'nios_curriculum_engine';
  savedInDatabase: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KidMcqAnswerItem {
  questionId: string;
  questionNumber: number;
  selectedOptionIndex: number | null;
  correctOptionIndex: number;
  isCorrect: boolean;
  marksAwarded: number;
  maxMarks: number;
}

export interface KidWrittenAnswerItem {
  questionId: string;
  questionNumber: number;
  writtenResponse: string;
  matchedKeywords: string[];
  marksAwarded: number;
  maxMarks: number;
  evaluatorFeedback: string;
  modelAnswer: string;
}

export interface KidTestAttemptDto {
  id: string;
  testId: string;
  kidId: string;
  parentId?: string;
  stageCode: StageCode;
  subjectCode: string;
  subjectName: string;
  lessonNumber: number;
  lessonTitle: string;
  setNumber: number;
  attemptNumber: number;
  retestMode: RetestMode;
  durationMinutes: number;
  startedAt: string;
  completedAt: string;
  timeSpentSeconds: number;
  endedBy: TestEndedBy;
  mcqAnswers: KidMcqAnswerItem[];
  writtenAnswers: KidWrittenAnswerItem[];
  mcqScore: number;
  writtenScore: number;
  totalScore: number;
  maxScore: number;
  percentage: number;
  grade: string;
  overallFeedback: string;
  createdAt: string;
}

export interface CompletedChapterDto {
  chapterKey: string;
  kidId: string;
  parentId?: string;
  stageCode: StageCode;
  subjectCode: string;
  subjectName: string;
  lessonNumber: number;
  lessonTitle: string;
  completed: boolean;
  completedAt: string;
  savedInDatabase: boolean;
}

export interface EvaluationResult {
  mcqAnswers: KidMcqAnswerItem[];
  writtenAnswers: KidWrittenAnswerItem[];
  mcqScore: number;
  writtenScore: number;
  totalScore: number;
  maxScore: number;
  percentage: number;
  grade: string;
  overallFeedback: string;
}

/** Test paper content (without persistence metadata). */
export interface GeneratedPaper {
  mcqQuestions: LessonMcqQuestion[];
  writtenQuestions: LessonWrittenQuestion[];
  generationSource: 'claude_ai' | 'gemini_ai' | 'nios_curriculum_engine';
}
