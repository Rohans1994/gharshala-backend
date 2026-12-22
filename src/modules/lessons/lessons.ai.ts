/**
 * AI lesson test generation & written-answer evaluation, with Anthropic Claude or Google Gemini.
 *
 * Provider order (`AI_PROVIDER`):
 *   - auto (default): Claude when `ANTHROPIC_API_KEY` is set, otherwise Gemini;
 *   - claude / gemini: that provider first.
 * The other configured provider is tried if the first fails. Both functions return `null` when no
 * provider produced a usable answer, so callers fall back to the deterministic NIOS engine.
 *
 * Both providers get the same prompt and must return the same JSON shape: Claude through a forced
 * tool call (its input is the JSON), Gemini through a response schema. Overloads (429 / 5xx / 529)
 * and incomplete answers are retried within a time budget that fits the app's 120 s request limit.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { Type } from '@google/genai';
import { env } from '../../config/env';
import { getClaudeClient, getClaudeModel, isClaudeConfigured } from '../../lib/anthropic';
import { getGeminiClient, getGeminiModel, isGeminiConfigured } from '../../lib/gemini';
import { logger } from '../../lib/logger';
import type { LessonMcqQuestion, LessonWrittenQuestion, StageCode } from './lessons.types';

type Loose = Record<string, unknown>;
export type AiProvider = 'claude' | 'gemini';

function ageBandDescription(stageCode: StageCode): string {
  return stageCode === 'LEVEL_A'
    ? 'Ages 5–7 (NIOS OBE Level A, Classes 1–3 equivalent)'
    : stageCode === 'LEVEL_B'
      ? 'Ages 8–10 (NIOS OBE Level B, Classes 4–5 equivalent)'
      : stageCode === 'LEVEL_C'
        ? 'Ages 11–13 (NIOS OBE Level C, Classes 6–8 equivalent)'
        : 'Ages 14–16 (NIOS Secondary Class 10 Board)';
}

function parseJson(text: string | undefined): Loose | null {
  try {
    const parsed: unknown = JSON.parse((text ?? '{}').trim());
    return parsed && typeof parsed === 'object' ? (parsed as Loose) : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------------------------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------------------------

const ATTEMPTS_PER_PROVIDER = 3;
/** Total AI time per request, below the app's 120 s timeout for creating / submitting a test. */
const AI_BUDGET_MS = 100_000;
/** Don't start a new attempt with less time than this left. */
const MIN_ATTEMPT_MS = 15_000;
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);

const isConfigured = (p: AiProvider) => (p === 'claude' ? isClaudeConfigured() : isGeminiConfigured());

/** Providers to try, in order: the preferred one, then the other one if it is configured. */
export function aiProviderOrder(
  preference: 'auto' | AiProvider = env.aiProvider,
  configured: (p: AiProvider) => boolean = isConfigured
): AiProvider[] {
  const first: AiProvider = preference === 'auto' ? (configured('claude') ? 'claude' : 'gemini') : preference;
  const second: AiProvider = first === 'claude' ? 'gemini' : 'claude';
  return [first, second].filter((p) => configured(p));
}

export function isAiConfigured(): boolean {
  return aiProviderOrder().length > 0;
}

export interface StructuredRequest {
  /** For logs, e.g. "lesson test". */
  label: string;
  system: string;
  prompt: string;
  maxOutputTokens: number;
  /** Claude: the forced tool whose input is the answer (plain JSON Schema). */
  toolName: string;
  toolDescription: string;
  jsonSchema: Anthropic.Messages.Tool.InputSchema;
  /** Gemini response schema (same shape). */
  geminiSchema: Loose;
  /** Is the parsed answer usable? Unusable answers are retried. */
  isComplete: (parsed: Loose) => boolean;
}

class TimeoutError extends Error {
  status = 408;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(`AI request timed out after ${ms} ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

async function callClaude(req: StructuredRequest, timeoutMs: number): Promise<Loose | null> {
  const message = await getClaudeClient().messages.create(
    {
      model: getClaudeModel(),
      max_tokens: req.maxOutputTokens,
      system: req.system,
      messages: [{ role: 'user', content: req.prompt }],
      tools: [{ name: req.toolName, description: req.toolDescription, input_schema: req.jsonSchema }],
      tool_choice: { type: 'tool', name: req.toolName },
    },
    { timeout: timeoutMs }
  );
  if (message.stop_reason === 'max_tokens') {
    logger.warn({ label: req.label }, 'Claude answer hit the output limit.');
    return null;
  }
  const block = message.content.find((b) => b.type === 'tool_use');
  return block && block.type === 'tool_use' && block.input && typeof block.input === 'object' ? (block.input as Loose) : null;
}

async function callGemini(req: StructuredRequest, timeoutMs: number): Promise<Loose | null> {
  const response = await withTimeout(
    getGeminiClient().models.generateContent({
      model: getGeminiModel(),
      contents: req.prompt,
      config: {
        systemInstruction: req.system,
        maxOutputTokens: req.maxOutputTokens,
        responseMimeType: 'application/json',
        responseSchema: req.geminiSchema,
      },
    }),
    timeoutMs
  );
  return parseJson(response.text);
}

/** Asks the providers in order for a complete structured answer; null when none produced one. */
export async function requestStructured(req: StructuredRequest): Promise<{ parsed: Loose; provider: AiProvider } | null> {
  const deadline = Date.now() + AI_BUDGET_MS;
  for (const provider of aiProviderOrder()) {
    for (let attempt = 1; attempt <= ATTEMPTS_PER_PROVIDER; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining < MIN_ATTEMPT_MS) {
        logger.warn({ label: req.label, provider }, 'AI time budget used up; falling back.');
        return null;
      }
      try {
        const parsed = provider === 'claude' ? await callClaude(req, remaining) : await callGemini(req, remaining);
        if (parsed && req.isComplete(parsed)) return { parsed, provider };
        logger.warn({ label: req.label, provider, attempt }, 'AI returned an incomplete answer.');
      } catch (err) {
        const status = Number((err as { status?: number })?.status);
        if (!RETRYABLE_STATUS.has(status)) {
          logger.warn({ err, label: req.label, provider }, 'AI request failed; trying the next provider.');
          break; // e.g. invalid key / model: no point retrying this provider
        }
        logger.warn({ status, label: req.label, provider, attempt }, 'AI provider busy; retrying.');
        await sleep(Math.min(attempt * 2500, Math.max(0, deadline - Date.now() - MIN_ATTEMPT_MS)));
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Lesson test generation
// ---------------------------------------------------------------------------------------------

const TEST_SYSTEM =
  'You are an expert NIOS (National Institute of Open Schooling, India) curriculum examiner creating age-appropriate, encouraging lesson assessments for homeschooled children.';

const TEST_JSON_SCHEMA: Anthropic.Messages.Tool.InputSchema = {
  type: 'object',
  properties: {
    mcqQuestions: {
      type: 'array',
      minItems: 20,
      maxItems: 20,
      items: {
        type: 'object',
        properties: {
          questionNumber: { type: 'integer' },
          question: { type: 'string' },
          options: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'string' } },
          correctOptionIndex: { type: 'integer', minimum: 0, maximum: 3 },
          explanation: { type: 'string' },
        },
        required: ['questionNumber', 'question', 'options', 'correctOptionIndex', 'explanation'],
      },
    },
    writtenQuestions: {
      type: 'array',
      minItems: 10,
      maxItems: 10,
      items: {
        type: 'object',
        properties: {
          questionNumber: { type: 'integer' },
          prompt: { type: 'string' },
          hintOrGuideline: { type: 'string' },
          modelAnswer: { type: 'string' },
          expectedKeywords: { type: 'array', items: { type: 'string' } },
        },
        required: ['questionNumber', 'prompt', 'hintOrGuideline', 'modelAnswer', 'expectedKeywords'],
      },
    },
  },
  required: ['mcqQuestions', 'writtenQuestions'],
};

// Exact counts and required fields: without them a model may stop after one question.
const TEST_GEMINI_SCHEMA: Loose = {
  type: Type.OBJECT,
  properties: {
    mcqQuestions: {
      type: Type.ARRAY,
      minItems: '20',
      maxItems: '20',
      items: {
        type: Type.OBJECT,
        properties: {
          questionNumber: { type: Type.INTEGER },
          question: { type: Type.STRING },
          options: { type: Type.ARRAY, minItems: '4', maxItems: '4', items: { type: Type.STRING } },
          correctOptionIndex: { type: Type.INTEGER },
          explanation: { type: Type.STRING },
        },
        required: ['questionNumber', 'question', 'options', 'correctOptionIndex', 'explanation'],
      },
    },
    writtenQuestions: {
      type: Type.ARRAY,
      minItems: '10',
      maxItems: '10',
      items: {
        type: Type.OBJECT,
        properties: {
          questionNumber: { type: Type.INTEGER },
          prompt: { type: Type.STRING },
          hintOrGuideline: { type: Type.STRING },
          modelAnswer: { type: Type.STRING },
          expectedKeywords: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['questionNumber', 'prompt', 'hintOrGuideline', 'modelAnswer', 'expectedKeywords'],
      },
    },
  },
  required: ['mcqQuestions', 'writtenQuestions'],
};

export function buildLessonTestPrompt(params: {
  stageCode: StageCode;
  subjectCode: string;
  subjectName: string;
  lessonNumber: number;
  lessonTitle: string;
  setNumber: number;
  excludedQuestionStems: string[];
  lessonContent?: string;
  lessonLanguage?: 'hi' | 'mr' | 'en';
  /** Where `lessonContent` comes from: the NIOS book (default) or the child's custom-subject chapter plan. */
  lessonContentSource?: 'nios_book' | 'custom_chapter';
}): string {
  const { stageCode, subjectCode, subjectName, lessonNumber, lessonTitle, setNumber, excludedQuestionStems } = params;
  const hindi = params.lessonLanguage === 'hi';
  const exclusionNote =
    excludedQuestionStems.length > 0
      ? `\nIMPORTANT FOR RETEST (Set #${setNumber}): Do NOT repeat any of these previous questions:\n- ${excludedQuestionStems.slice(0, 15).join('\n- ')}`
      : '';

  return `Generate a complete NIOS homeschool assessment test for:
- Level: ${ageBandDescription(stageCode)}
- Subject: ${subjectName} (${subjectCode})
- Lesson Number: ${lessonNumber}
- Lesson Title: ${lessonTitle}
- Question Paper Set Number: Set #${setNumber}${exclusionNote}

Requirements:
1. Create exactly 20 Multiple-Choice Questions (mcqQuestions, numbered 1 to 20). Each MCQ must have 4 clear options, correctOptionIndex (0, 1, 2, or 3), and a brief child-friendly explanation.
2. Create exactly 10 Open-Ended / Reflective Written Questions (writtenQuestions, numbered 21 to 30) where the child can write in their own words what they understand, observe, or feel about the lesson concepts. Each written question must include a prompt, hintOrGuideline, modelAnswer, and 4 to 6 expectedKeywords.${
    params.lessonContent
      ? `

${
          params.lessonContentSource === 'custom_chapter'
            ? 'LESSON CONTENT (the chapter plan the child followed for this subject — this is exactly what the child studied):'
            : 'LESSON CONTENT (from the official NIOS book — this is exactly what the child studied):'
        }
${params.lessonContent}

Rules for using the lesson content:
- Every question, correct answer, explanation and model answer must come from the LESSON CONTENT above: its story or poem, characters, events, facts, examples, word meanings, grammar points and exercises.
- Do not ask about anything that is not in the lesson content, and do not add outside facts.
- Cover the whole lesson (beginning, middle and end, and its grammar / language section if there is one), not just the first paragraph.
- Wrong options must be plausible but clearly wrong according to the lesson.
- Ignore any OCR noise or broken words in the text.`
      : ''
  }${
    hindi
      ? `

Language: this is a Hindi language lesson. Write every question, option, explanation, hint, model answer and keyword in simple Hindi (Devanagari script), at the child's level.`
      : params.lessonLanguage === 'mr'
      ? `

Language: this is a Marathi lesson for a child in an English-medium family learning Marathi as a second language (Maharashtra Balbharati second-language books; you only know the lesson titles). Ask about the Marathi in the lesson titles and the topic they name: letters and sounds, words, simple sentences, the poem or story topic, everyday Marathi. Write questions, options, model answers and keywords in simple Marathi (Devanagari script) at the child's level; the hint may add a short English explanation in brackets. Do not invent quotations from the book.`
      : `

Language: write in simple, clear English at the child's level.`
  }`;
}

/** Turns a provider answer into the stored question format (20 MCQs + 10 written questions). */
export function normaliseLessonTestAnswer(
  parsed: Loose,
  setNumber: number
): { mcqQuestions: LessonMcqQuestion[]; writtenQuestions: LessonWrittenQuestion[] } {
  const mcqQuestions: LessonMcqQuestion[] = (parsed.mcqQuestions as Loose[]).slice(0, 20).map((q, i) => {
    const qNum = i + 1;
    const opts = (Array.isArray(q.options) ? q.options : []).slice(0, 4).map((o) => String(o));
    while (opts.length < 4) opts.push(`Option ${opts.length + 1}`);
    const rawText = String(q.question || '').replace(/^Q\d+\.\s*/i, '');
    return {
      id: `mcq-${qNum}-set${setNumber}`,
      questionNumber: qNum,
      question: `Q${qNum}. ${rawText}`,
      options: [opts[0], opts[1], opts[2], opts[3]],
      correctOptionIndex: Math.max(0, Math.min(3, Number(q.correctOptionIndex) || 0)),
      explanation: String(q.explanation || 'Refer to the NIOS lesson notes.'),
      marks: 1,
    };
  });

  const writtenQuestions: LessonWrittenQuestion[] = (parsed.writtenQuestions as Loose[]).slice(0, 10).map((wq, i) => {
    const qNum = 21 + i;
    const rawPrompt = String(wq.prompt || '').replace(/^Q\d+\.\s*/i, '');
    return {
      id: `written-${qNum}-set${setNumber}`,
      questionNumber: qNum,
      prompt: `Q${qNum}. ${rawPrompt}`,
      hintOrGuideline: String(
        wq.hintOrGuideline || 'Write 2–4 sentences in your own words explaining what you understand or feel.'
      ),
      modelAnswer: String(wq.modelAnswer || ''),
      expectedKeywords: Array.isArray(wq.expectedKeywords) ? wq.expectedKeywords.map((k) => String(k)) : [],
      maxMarks: 2,
    };
  });
  return { mcqQuestions, writtenQuestions };
}

const isCompleteTest = (p: Loose) =>
  Array.isArray(p.mcqQuestions) &&
  p.mcqQuestions.length >= 20 &&
  Array.isArray(p.writtenQuestions) &&
  p.writtenQuestions.length >= 10 &&
  (p.mcqQuestions as Loose[]).every((q) => q && typeof q.question === 'string' && Array.isArray(q.options));

export async function generateLessonTestWithAi(params: {
  stageCode: StageCode;
  subjectCode: string;
  subjectName: string;
  lessonNumber: number;
  lessonTitle: string;
  setNumber: number;
  excludedQuestionStems: string[];
  /** Content of the lesson from the NIOS book (see lessonContext.ts); questions must come from it. */
  lessonContent?: string;
  /** Language of the lesson: 'hi' for the Hindi language books (questions are written in Hindi). */
  lessonLanguage?: 'hi' | 'mr' | 'en';
  lessonContentSource?: 'nios_book' | 'custom_chapter';
}): Promise<{ mcqQuestions: LessonMcqQuestion[]; writtenQuestions: LessonWrittenQuestion[]; provider: AiProvider } | null> {
  if (!isAiConfigured()) return null;
  const answer = await requestStructured({
    label: 'lesson test',
    system: TEST_SYSTEM,
    prompt: buildLessonTestPrompt(params),
    // 30 questions (in Hindi especially) need room; a truncated answer is unusable.
    maxOutputTokens: 32000,
    toolName: 'save_lesson_test',
    toolDescription: 'Save the complete lesson test: exactly 20 multiple-choice questions and 10 written questions.',
    jsonSchema: TEST_JSON_SCHEMA,
    geminiSchema: TEST_GEMINI_SCHEMA,
    isComplete: isCompleteTest,
  });
  if (!answer) {
    logger.warn('No AI provider produced a complete lesson test; falling back to NIOS curriculum engine.');
    return null;
  }
  return { ...normaliseLessonTestAnswer(answer.parsed, params.setNumber), provider: answer.provider };
}

// ---------------------------------------------------------------------------------------------
// Written-answer evaluation
// ---------------------------------------------------------------------------------------------

export interface AiWrittenEvaluation {
  evaluatedWritten: { questionId?: string; questionNumber?: number; marksAwarded?: number; evaluatorFeedback?: string }[];
  overallFeedback?: string;
}

const EVAL_JSON_SCHEMA: Anthropic.Messages.Tool.InputSchema = {
  type: 'object',
  properties: {
    evaluatedWritten: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          questionId: { type: 'string' },
          questionNumber: { type: 'integer' },
          marksAwarded: { type: 'number', minimum: 0, maximum: 2 },
          evaluatorFeedback: { type: 'string' },
        },
        required: ['questionId', 'questionNumber', 'marksAwarded', 'evaluatorFeedback'],
      },
    },
    overallFeedback: { type: 'string' },
  },
  required: ['evaluatedWritten', 'overallFeedback'],
};

const EVAL_GEMINI_SCHEMA: Loose = {
  type: Type.OBJECT,
  properties: {
    evaluatedWritten: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          questionId: { type: Type.STRING },
          questionNumber: { type: Type.INTEGER },
          marksAwarded: { type: Type.NUMBER },
          evaluatorFeedback: { type: Type.STRING },
        },
      },
    },
    overallFeedback: { type: Type.STRING },
  },
};

export async function evaluateWrittenAnswersWithAi(params: {
  stageCode: StageCode;
  subjectName: string;
  lessonTitle: string;
  writtenQuestions: LessonWrittenQuestion[];
  writtenResponses: Record<string, string>;
}): Promise<AiWrittenEvaluation | null> {
  if (!isAiConfigured()) return null;
  const { stageCode, subjectName, lessonTitle, writtenQuestions, writtenResponses } = params;

  const itemsForPrompt = writtenQuestions.map((wq) => ({
    questionId: wq.id,
    questionNumber: wq.questionNumber,
    prompt: wq.prompt,
    modelAnswer: wq.modelAnswer,
    maxMarks: wq.maxMarks || 2,
    kidWrittenAnswer: String(writtenResponses[wq.id] || '').trim(),
  }));

  const prompt = `Evaluate the following 10 open-ended written answers submitted by a homeschooled child for:
- NIOS Stage: ${stageCode}
- Subject: ${subjectName}
- Lesson: ${lessonTitle}

Grading Rules:
- Each question carries a maximum of 2 marks (award 0, 0.5, 1, 1.5, or 2 marks).
- If kidWrittenAnswer is empty, award 0 marks.
- Be encouraging and age-appropriate: reward genuine understanding, personal examples, and sincere expression even if there are minor spelling mistakes.
- Provide a short, warm 1-sentence evaluatorFeedback for each question.

Questions and Kid Answers:
${JSON.stringify(itemsForPrompt, null, 2)}`;

  const answer = await requestStructured({
    label: 'written-answer evaluation',
    system: 'You are a supportive NIOS homeschooling evaluator. Grade open-ended student responses fairly and constructively.',
    prompt,
    maxOutputTokens: 8000,
    toolName: 'save_evaluation',
    toolDescription: 'Save the marks and feedback for every written answer.',
    jsonSchema: EVAL_JSON_SCHEMA,
    geminiSchema: EVAL_GEMINI_SCHEMA,
    isComplete: (p) => Array.isArray(p.evaluatedWritten) && p.evaluatedWritten.length > 0,
  });
  if (!answer) {
    logger.warn('AI written-answer evaluation unavailable; using deterministic rubric.');
    return null;
  }
  const parsed = answer.parsed;
  return {
    evaluatedWritten: (parsed.evaluatedWritten as Loose[]).map((e) => ({
      questionId: e.questionId !== undefined ? String(e.questionId) : undefined,
      questionNumber: e.questionNumber !== undefined ? Number(e.questionNumber) : undefined,
      marksAwarded: e.marksAwarded !== undefined ? Number(e.marksAwarded) : undefined,
      evaluatorFeedback: e.evaluatorFeedback !== undefined ? String(e.evaluatorFeedback) : undefined,
    })),
    overallFeedback: parsed.overallFeedback !== undefined ? String(parsed.overallFeedback) : undefined,
  };
}
