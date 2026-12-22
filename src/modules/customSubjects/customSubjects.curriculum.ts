/**
 * Chapter plans for a parent's own subject (docs/plans/custom-subject-curriculum-plan.md).
 *
 * Pure functions: plan size, the reference note (Indian school stages + teaching fundamentals),
 * AI prompts and schemas, checks / clean-up of AI answers, safety rules and the template plan used
 * when no AI answer is available. The service (customSubjects.service.ts) calls the AI and stores.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { Type } from '@google/genai';
import type { StageCode } from '../lessons/lessons.types';
import type { ChapterKind, CustomChapterDto, CustomChapterProject, GenerationInput, SessionPlan } from './customSubjects.types';

type Loose = Record<string, unknown>;

export const MIN_CHAPTERS = 8;
export const MAX_CHAPTERS = 16;
/** Sessions that teach one chapter (learn, practice, revise/explore). */
const SESSIONS_PER_CHAPTER = 3;
export const MAX_REGENERATIONS = 2;
/** Chapters per "details" AI call. */
export const DETAIL_BATCH_SIZE = 4;

/** Same code the Tests tab uses for custom subjects ("Chess" -> "CUSTOM-CHESS"); keep both in sync. */
export function customSubjectCode(name: string): string {
  const slug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 18);
  return `CUSTOM-${slug || 'SUBJ'}`;
}

/** chapters = target weeks × weekly sessions ÷ 3, kept between 8 and 16. */
export function chapterCountFor(targetWeeks: number, sessionsPerWeek: number): number {
  const raw = Math.round((Math.max(1, targetWeeks) * Math.max(1, sessionsPerWeek)) / SESSIONS_PER_CHAPTER);
  return Math.max(MIN_CHAPTERS, Math.min(MAX_CHAPTERS, raw));
}

// ---------------------------------------------------------------------------------------------
// Reference note: India's school stages (NCF 2022/2023) and general teaching fundamentals
// ---------------------------------------------------------------------------------------------

const STAGE_NOTES: Record<StageCode, string> = {
  LEVEL_A:
    'NIOS OBE Level A (about Class 1–3). Matches the NCF Foundational / early Preparatory stage: learning through play, stories, songs, movement and handling real objects; concrete first, then pictures, then symbols; very short focused tasks (5–10 minutes) with a lot of talking; light reading and writing; an adult is with the child for most activities.',
  LEVEL_B:
    'NIOS OBE Level B (about Class 4–5). Matches the NCF Preparatory stage: activity- and discovery-based learning; simple terms and simple reasons ("why"); drawing, making, observing, simple measuring and recording; short reading and writing; talking it over with family; tasks of 10–20 minutes.',
  LEVEL_C:
    'NIOS OBE Level C (about Class 6–8). Matches the NCF Middle stage: concepts and reasons, experiments and structured practice, simple research (observe, ask, look up, interview family), notes and diagrams, the start of independent work; tasks of 20–40 minutes.',
  SECONDARY_10:
    'NIOS Secondary (Class 9–10). Matches the NCF Secondary stage: deeper concepts, analysis and reasoning, independent projects, presenting findings; tasks of up to 45–60 minutes.',
};

const FUNDAMENTALS = [
  'Fundamentals first, then technique, then applying it, then creating something; later chapters revisit and build on earlier ones (a spiral).',
  'Learning goals move up step by step: remember and understand → apply → analyse → create (the last chapters).',
  'Every chapter mixes understanding (what and why), practical work (doing) and a little reflection (what did I learn?).',
  'Each chapter is taught through four kinds of sessions: learn (an adult introduces it), practice, revise and explore (hands-on or a small investigation).',
  'Simple, age-appropriate research where it fits: observe, ask family members, look at real examples, record findings.',
  'Use low-cost materials found in an Indian (Mumbai) home; prefer offline activities and keep screen time low.',
  'Use Indian examples, culture and everyday life where it is natural.',
  'Safety: anything with sharp tools, heat, flames, cooking, chemicals, electricity, water or going outside needs an adult — say so clearly.',
  'The child is a beginner in this subject.',
  'The last chapter is a showcase project that brings earlier chapters together.',
  'This is an enrichment subject chosen by the family; it is not part of NIOS exams. Never claim approval or certification by NIOS, CBSE or any board.',
];

export function referenceNote(stageCode: StageCode, childAgeYears?: number | null): string {
  return [
    `Child: ${childAgeYears ? `${childAgeYears} years old, ` : ''}${STAGE_NOTES[stageCode]}`,
    'Teaching fundamentals to follow:',
    ...FUNDAMENTALS.map((f) => `- ${f}`),
  ].join('\n');
}

export const CURRICULUM_SYSTEM =
  'You are an experienced curriculum designer for Indian homeschooling families. You write clear, safe, age-appropriate chapter plans for children, grounded in India\'s National Curriculum Framework stages and sound teaching fundamentals. You never claim that a plan is approved or certified by NIOS, CBSE or any board.';

function contextBlock(input: GenerationInput, chapterCount: number): string {
  return [
    `Subject (chosen by the parents): ${input.name}`,
    referenceNote(input.stageCode, input.childAgeYears),
    `Plan length: ${input.targetWeeks} weeks, about ${input.sessionsPerWeek} weekday session(s) per week${
      input.sessionMinutes ? ` of about ${input.sessionMinutes} minutes` : ''
    }, so exactly ${chapterCount} chapters.`,
    input.otherSubjects?.length ? `The child also studies: ${input.otherSubjects.join(', ')} (link to them where it is natural).` : '',
    input.budgetBand ? `Family budget for materials: ${input.budgetBand}.` : '',
    'If the subject is not suitable for a child of this age, plan a safe, age-appropriate introduction to the closest suitable topic and say so in the first chapter summary.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

// ---------------------------------------------------------------------------------------------
// Step 1: outline
// ---------------------------------------------------------------------------------------------

export function buildOutlinePrompt(input: GenerationInput, chapterCount: number): string {
  return `${contextBlock(input, chapterCount)}

Write the chapter outline for this subject.
For each of the ${chapterCount} chapters (numbered 1 to ${chapterCount}, in teaching order) give:
- title: short and child-friendly (max 8 words), without the word "Chapter" or a number;
- summary: 1–2 sentences on what the child does and learns;
- learningGoals: 2–3 "I can …" statements for this child's age, getting harder through the plan;
- keyIdeas: 2–5 key words or ideas taught;
- kind: "theory", "skill", "practical" or "project" (the last chapter is "project").`;
}

const KINDS: ChapterKind[] = ['theory', 'skill', 'practical', 'project'];

export const OUTLINE_JSON_SCHEMA = (n: number): Anthropic.Messages.Tool.InputSchema => ({
  type: 'object',
  properties: {
    chapters: {
      type: 'array',
      minItems: n,
      maxItems: n,
      items: {
        type: 'object',
        properties: {
          chapterNumber: { type: 'integer' },
          title: { type: 'string' },
          summary: { type: 'string' },
          learningGoals: { type: 'array', minItems: 2, maxItems: 3, items: { type: 'string' } },
          keyIdeas: { type: 'array', minItems: 2, maxItems: 5, items: { type: 'string' } },
          kind: { type: 'string', enum: KINDS },
        },
        required: ['chapterNumber', 'title', 'summary', 'learningGoals', 'keyIdeas', 'kind'],
      },
    },
  },
  required: ['chapters'],
});

export const OUTLINE_GEMINI_SCHEMA = (n: number): Loose => ({
  type: Type.OBJECT,
  properties: {
    chapters: {
      type: Type.ARRAY,
      minItems: String(n),
      maxItems: String(n),
      items: {
        type: Type.OBJECT,
        properties: {
          chapterNumber: { type: Type.INTEGER },
          title: { type: Type.STRING },
          summary: { type: Type.STRING },
          learningGoals: { type: Type.ARRAY, items: { type: Type.STRING } },
          keyIdeas: { type: Type.ARRAY, items: { type: Type.STRING } },
          kind: { type: Type.STRING, enum: KINDS },
        },
        required: ['chapterNumber', 'title', 'summary', 'learningGoals', 'keyIdeas', 'kind'],
      },
    },
  },
  required: ['chapters'],
});

const str = (v: unknown, max = 600) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const strList = (v: unknown, maxItems: number, maxLen = 200) =>
  (Array.isArray(v) ? v : [])
    .map((x) => str(x, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
const titleKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, ' ').trim();
/** "Chapter 3: Openings" / "3. Openings" -> "Openings". */
const cleanTitle = (t: string) => str(t, 120).replace(/^(chapter|lesson)\s*\d+\s*[:.\-–]\s*/i, '').replace(/^\d+\s*[:.\-–]\s*/, '').trim();

export interface OutlineChapter {
  chapterNumber: number;
  title: string;
  summary: string;
  learningGoals: string[];
  keyIdeas: string[];
  kind: ChapterKind;
}

/** Cleans an outline answer; null when it is not usable (wrong count, duplicates, missing goals). */
export function normaliseOutline(parsed: Loose, chapterCount: number): OutlineChapter[] | null {
  const raw = Array.isArray(parsed.chapters) ? (parsed.chapters as Loose[]) : [];
  if (raw.length < chapterCount) return null;
  const chapters = raw.slice(0, chapterCount).map(
    (c, i): OutlineChapter => ({
      chapterNumber: i + 1,
      title: cleanTitle(String(c.title ?? '')),
      summary: str(c.summary, 400),
      learningGoals: strList(c.learningGoals, 3),
      keyIdeas: strList(c.keyIdeas, 5, 80),
      kind: KINDS.includes(c.kind as ChapterKind) ? (c.kind as ChapterKind) : 'skill',
    })
  );
  if (chapters.some((c) => !c.title || c.learningGoals.length < 1)) return null;
  if (new Set(chapters.map((c) => titleKey(c.title))).size !== chapters.length) return null;
  chapters[chapters.length - 1].kind = 'project';
  return chapters;
}

export const isCompleteOutline = (n: number) => (p: Loose) => normaliseOutline(p, n) !== null;

// ---------------------------------------------------------------------------------------------
// Step 2: chapter details
// ---------------------------------------------------------------------------------------------

export function buildDetailsPrompt(input: GenerationInput, allChapters: OutlineChapter[], batch: OutlineChapter[]): string {
  const outline = allChapters.map((c) => `${c.chapterNumber}. ${c.title} — ${c.summary}`).join('\n');
  const targets = batch
    .map((c) => `Chapter ${c.chapterNumber}: ${c.title}\n  Summary: ${c.summary}\n  Goals: ${c.learningGoals.join('; ')}\n  Key ideas: ${c.keyIdeas.join(', ')}`)
    .join('\n');
  return `${contextBlock(input, allChapters.length)}

The full chapter outline:
${outline}

Write the details for these chapters only:
${targets}

For each chapter give:
- sessionPlan: what the child does in each session type — learn (an adult introduces the idea), practice, revise, explore (hands-on or a small investigation). 1–3 sentences each, fitting the session length.
- adultLed: true when the chapter needs an adult the whole time (tools, heat, flames, cooking, chemicals, electricity, water, going outside), otherwise false;
- safetyNotes: what the adult must watch out for, or "" when nothing special;
- project: one weekend project for this chapter — title (max 10 words), 3–6 short steps, materials (low-cost, found at home), outcome (what the child shows at the end) and successChecklist (3 short points);
- checkQuestions: 3–5 short questions that check this chapter's goals.`;
}

export const DETAILS_JSON_SCHEMA = (n: number): Anthropic.Messages.Tool.InputSchema => ({
  type: 'object',
  properties: {
    chapters: {
      type: 'array',
      minItems: n,
      maxItems: n,
      items: {
        type: 'object',
        properties: {
          chapterNumber: { type: 'integer' },
          sessionPlan: {
            type: 'object',
            properties: {
              learn: { type: 'string' },
              practice: { type: 'string' },
              revise: { type: 'string' },
              explore: { type: 'string' },
            },
            required: ['learn', 'practice', 'revise', 'explore'],
          },
          adultLed: { type: 'boolean' },
          safetyNotes: { type: 'string' },
          project: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              steps: { type: 'array', minItems: 3, maxItems: 6, items: { type: 'string' } },
              materials: { type: 'array', items: { type: 'string' } },
              outcome: { type: 'string' },
              successChecklist: { type: 'array', minItems: 3, maxItems: 3, items: { type: 'string' } },
            },
            required: ['title', 'steps', 'materials', 'outcome', 'successChecklist'],
          },
          checkQuestions: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'string' } },
        },
        required: ['chapterNumber', 'sessionPlan', 'adultLed', 'safetyNotes', 'project', 'checkQuestions'],
      },
    },
  },
  required: ['chapters'],
});

export const DETAILS_GEMINI_SCHEMA = (n: number): Loose => ({
  type: Type.OBJECT,
  properties: {
    chapters: {
      type: Type.ARRAY,
      minItems: String(n),
      maxItems: String(n),
      items: {
        type: Type.OBJECT,
        properties: {
          chapterNumber: { type: Type.INTEGER },
          sessionPlan: {
            type: Type.OBJECT,
            properties: {
              learn: { type: Type.STRING },
              practice: { type: Type.STRING },
              revise: { type: Type.STRING },
              explore: { type: Type.STRING },
            },
            required: ['learn', 'practice', 'revise', 'explore'],
          },
          adultLed: { type: Type.BOOLEAN },
          safetyNotes: { type: Type.STRING },
          project: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              steps: { type: Type.ARRAY, items: { type: Type.STRING } },
              materials: { type: Type.ARRAY, items: { type: Type.STRING } },
              outcome: { type: Type.STRING },
              successChecklist: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['title', 'steps', 'materials', 'outcome', 'successChecklist'],
          },
          checkQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['chapterNumber', 'sessionPlan', 'adultLed', 'safetyNotes', 'project', 'checkQuestions'],
      },
    },
  },
  required: ['chapters'],
});

export interface ChapterDetails {
  sessionPlan: SessionPlan;
  adultLed: boolean;
  safetyNotes: string;
  project: CustomChapterProject;
  checkQuestions: string[];
}

/** Cleans a details answer, keyed by chapter number; null when it does not cover the batch. */
export function normaliseDetails(parsed: Loose, batch: OutlineChapter[]): Map<number, ChapterDetails> | null {
  const raw = Array.isArray(parsed.chapters) ? (parsed.chapters as Loose[]) : [];
  const out = new Map<number, ChapterDetails>();
  raw.forEach((c, i) => {
    // Prefer the stated number; fall back to the position in the batch.
    const stated = Number(c.chapterNumber);
    const number = batch.some((b) => b.chapterNumber === stated) ? stated : batch[i]?.chapterNumber;
    if (!number || out.has(number)) return;
    const sp = (c.sessionPlan ?? {}) as Loose;
    const pj = (c.project ?? {}) as Loose;
    const details: ChapterDetails = {
      sessionPlan: { learn: str(sp.learn), practice: str(sp.practice), revise: str(sp.revise), explore: str(sp.explore) },
      adultLed: c.adultLed === true,
      safetyNotes: str(c.safetyNotes, 400),
      project: {
        title: cleanTitle(String(pj.title ?? '')),
        steps: strList(pj.steps, 6),
        materials: strList(pj.materials, 10, 80),
        outcome: str(pj.outcome, 300),
        successChecklist: strList(pj.successChecklist, 3),
      },
      checkQuestions: strList(c.checkQuestions, 5, 240),
    };
    const ok =
      details.sessionPlan.learn && details.sessionPlan.practice && details.project.title && details.project.steps.length >= 2 && details.checkQuestions.length >= 2;
    if (ok) out.set(number, details);
  });
  return batch.every((b) => out.has(b.chapterNumber)) ? out : null;
}

export const isCompleteDetails = (batch: OutlineChapter[]) => (p: Loose) => normaliseDetails(p, batch) !== null;

// ---------------------------------------------------------------------------------------------
// Safety (enforced in code, not left to the AI)
// ---------------------------------------------------------------------------------------------

const RISK_WORDS =
  /\b(knife|knives|scissors?|cutters?|blades?|saw|hammer|nails?|drill|glue gun|needles?|flames?|fire|candles?|matchsticks?|lighter|stove|gas|ovens?|cook(ing)?|bake|baking|boil(ing)?|fry(ing)?|hot|heat(ing)?|iron(ing)?|kettle|chemicals?|acids?|bleach|electric(al|ity)?|batter(y|ies)|wires?|solder(ing)?|sockets?|swim(ming)?|pool|climb(ing)?|ladder|traffic|road)\b/i;

const DEFAULT_SAFETY_NOTE =
  'An adult must stay with the child for this chapter: it uses tools, heat or other things that need care.';

/** Chapters whose text mentions tools, heat, cooking, chemicals, electricity … are always adult-led. */
export function applySafetyRules<T extends { adultLed: boolean; safetyNotes: string }>(chapter: T, text: string): T {
  if (!RISK_WORDS.test(text)) return chapter;
  return { ...chapter, adultLed: true, safetyNotes: chapter.safetyNotes || DEFAULT_SAFETY_NOTE };
}

export function chapterText(c: Pick<CustomChapterDto, 'title' | 'summary' | 'sessionPlan' | 'project' | 'safetyNotes'>): string {
  return [
    c.title,
    c.summary,
    ...Object.values(c.sessionPlan || {}),
    c.project?.title,
    ...(c.project?.steps || []),
    ...(c.project?.materials || []),
  ]
    .filter(Boolean)
    .join(' ');
}

// ---------------------------------------------------------------------------------------------
// Template plan (no AI answer) and template details for chapters the AI left out
// ---------------------------------------------------------------------------------------------

const TEMPLATE_STEPS: { title: string; summary: string; kind: ChapterKind }[] = [
  { title: 'Getting to know {n}', summary: 'What {n} is, where we see it around us and why people enjoy it.', kind: 'theory' },
  { title: 'Words, tools and materials', summary: 'The basic words, tools and materials used in {n}.', kind: 'theory' },
  { title: 'First basic skills', summary: 'The first simple skills of {n}, step by step with an adult.', kind: 'skill' },
  { title: 'Practising the basics', summary: 'Short daily practice of the first skills until they feel easy.', kind: 'skill' },
  { title: 'Learning from good examples', summary: 'Watching and copying good examples of {n} and noticing what makes them good.', kind: 'skill' },
  { title: 'Building on the basics', summary: 'A new skill that builds on the first ones.', kind: 'skill' },
  { title: 'Putting skills together', summary: 'Using two or three skills together in one small piece of work.', kind: 'practical' },
  { title: '{n} in everyday life', summary: 'Where {n} is used at home, in Mumbai and in India.', kind: 'theory' },
  { title: 'A small challenge', summary: 'A short challenge to try the skills without help.', kind: 'practical' },
  { title: 'Finding out more', summary: 'A mini research: ask family members, observe and record findings about {n}.', kind: 'practical' },
  { title: 'Creating something new', summary: 'Making a small piece of {n} of your own.', kind: 'practical' },
  { title: 'Spotting and fixing mistakes', summary: 'Looking back at earlier work, finding mistakes and improving it.', kind: 'skill' },
  { title: 'Sharing and teaching', summary: 'Showing and explaining a skill to a family member.', kind: 'practical' },
  { title: 'A bigger practice piece', summary: 'A longer piece of work using most of the skills learned.', kind: 'practical' },
  { title: 'Review of everything learned', summary: 'Revising all chapters with games, questions and practice.', kind: 'theory' },
];
const TEMPLATE_SHOWCASE = { title: 'Showcase: my {n} project', summary: 'A final project that brings the chapters together, shown to the family.', kind: 'project' as ChapterKind };

export function templateOutline(name: string, chapterCount: number): OutlineChapter[] {
  const fill = (s: string) => s.replace(/\{n\}/g, name);
  const steps = TEMPLATE_STEPS.slice(0, Math.max(1, chapterCount - 1));
  return [...steps, TEMPLATE_SHOWCASE].map((s, i) => ({
    chapterNumber: i + 1,
    title: fill(s.title),
    summary: fill(s.summary),
    learningGoals: [`I can explain what this chapter of ${name} is about.`, `I can show what I practised in this chapter.`],
    keyIdeas: [name],
    kind: s.kind,
  }));
}

export function templateDetails(name: string, c: OutlineChapter): ChapterDetails {
  return {
    sessionPlan: {
      learn: `An adult introduces "${c.title}": talk about it, show an example and try it together.`,
      practice: `Practise "${c.title}" in short rounds; the adult checks and encourages.`,
      revise: `Recap what was learned in "${c.title}" and answer the check questions.`,
      explore: `Try a small activity or find a real-life example of "${c.title}" at home.`,
    },
    adultLed: false,
    safetyNotes: '',
    project: {
      title: `${name}: ${c.title}`,
      steps: ['Plan what you will make or show.', 'Gather simple materials from home.', 'Make or practise it.', 'Show it to the family and explain what you learned.'],
      materials: ['Notebook', 'Pencil and colours', 'Things found at home'],
      outcome: `A small piece of work or a short demonstration of "${c.title}".`,
      successChecklist: ['I finished it myself.', 'I can explain how I did it.', 'I used what I learned in this chapter.'],
    },
    checkQuestions: [`What is "${c.title}" about?`, `What did you practise in this chapter?`, `What would you like to try next?`],
  };
}

// ---------------------------------------------------------------------------------------------
// Chapter content for tests (questions are written only from this)
// ---------------------------------------------------------------------------------------------

export function chapterContentForTest(subjectName: string, c: CustomChapterDto): string {
  const sp = c.sessionPlan || ({} as SessionPlan);
  return [
    `Subject: ${subjectName}`,
    `Lesson title: ${c.title}`,
    c.summary ? `Summary: ${c.summary}` : '',
    c.learningGoals.length ? `What the child learns in this lesson:\n- ${c.learningGoals.join('\n- ')}` : '',
    c.keyIdeas.length ? `Key ideas: ${c.keyIdeas.join(', ')}` : '',
    [sp.learn && `Learn: ${sp.learn}`, sp.practice && `Practice: ${sp.practice}`, sp.revise && `Revise: ${sp.revise}`, sp.explore && `Explore: ${sp.explore}`]
      .filter(Boolean)
      .join('\n'),
    c.project ? `Weekend project: ${c.project.title}. Steps: ${c.project.steps.join(' ')} Outcome: ${c.project.outcome}` : '',
    c.checkQuestions.length ? `Check questions from the plan:\n- ${c.checkQuestions.join('\n- ')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Sub-topics for the deterministic fallback test paper. */
export function chapterSubTopics(c: CustomChapterDto): string[] {
  return [...c.keyIdeas, ...c.learningGoals]
    .map((s) => s.replace(/[.;:]+$/, '').trim())
    .filter((s) => s.length >= 3 && s.length <= 120)
    .slice(0, 10);
}
