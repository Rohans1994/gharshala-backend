import type { StageCode } from '../lessons/lessons.types';

export type ChapterKind = 'theory' | 'skill' | 'practical' | 'project';
export type CurriculumStatus = 'generating' | 'detailing' | 'ready' | 'failed';
export type CurriculumSource = 'ai' | 'template';

export interface SessionPlan {
  learn: string;
  practice: string;
  revise: string;
  explore: string;
}

export interface CustomChapterProject {
  title: string;
  steps: string[];
  materials: string[];
  outcome: string;
  successChecklist: string[];
}

export interface CustomChapterDto {
  chapterNumber: number;
  title: string;
  summary: string;
  learningGoals: string[];
  keyIdeas: string[];
  kind: ChapterKind;
  sessionPlan: SessionPlan | null;
  adultLed: boolean;
  safetyNotes: string;
  project: CustomChapterProject | null;
  checkQuestions: string[];
  editedByParent: boolean;
}

export interface CustomSubjectDto {
  id: string;
  kidId: string;
  subjectCode: string;
  name: string;
  stageCode: StageCode;
  status: CurriculumStatus;
  source: CurriculumSource;
  chapterCount: number;
  regenerationsUsed: number;
  regenerationsLeft: number;
  /** True while chapters or their details are still being written. */
  inProgress: boolean;
  chapters: CustomChapterDto[];
  updatedAt: string;
}

/** What the plan is written for (stored so a regeneration uses the same inputs). */
export interface GenerationInput {
  name: string;
  stageCode: StageCode;
  childAgeYears?: number | null;
  targetWeeks: number;
  sessionsPerWeek: number;
  sessionMinutes?: number | null;
  otherSubjects?: string[];
  budgetBand?: string | null;
}
