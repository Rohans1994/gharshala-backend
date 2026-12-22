/**
 * Drafts one weekend project per Marathi study unit (A111 / B111 / C111) with AI.
 *
 * Only the unit's class, lesson titles and the child's level are sent — never text from the
 * Balbharati books (no written permission yet). Projects are our own: at-home, low-cost activities
 * that practise the unit's Marathi in an English-medium family, with safety rules for anything that
 * needs an adult. Output: seed/balbharati-marathi/projects.draft.json (to be reviewed by a Marathi
 * teacher; `reviewed` stays false until then). Existing drafts are kept unless --force.
 *
 * Usage: npx tsx --env-file=.env scripts/draftBalbharatiMarathiProjects.ts [--force] [A111 B111 C111]
 */
import fs from 'node:fs';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { Type } from '@google/genai';
import { isAiConfigured, requestStructured } from '../src/modules/lessons/lessons.ai';
import { buildUnits, SEED_DIR, unitKey, type MarathiUnit } from './balbharatiMarathiUnits';

const OUT = path.join(SEED_DIR, 'projects.draft.json');
const BATCH = 8;

export interface ProjectDraft {
  key: string;
  code: string;
  unitNumber: number;
  classNumber: number;
  lessons: string[];
  projectTitle: string;
  steps: string[];
  materials: string[];
  outcome: string;
  adultNeeded: boolean;
  provider: string;
  generatedAt: string;
  reviewed: boolean;
}

const LEVEL_NOTE: Record<string, string> = {
  A111: 'NIOS OBE Level A (Classes 1–3, about 6–8 years old). Beginner reader: letters, sounds, simple words; very short tasks, lots of speaking, drawing and play; an adult helps.',
  B111: 'NIOS OBE Level B (Classes 4–5, about 9–10 years old). Reads short texts and poems; writes simple sentences; tasks of 15–30 minutes.',
  C111: 'NIOS OBE Level C (Classes 6–8, about 11–13 years old). Reads stories, letters and poems; writes paragraphs and letters; small research and presentation; tasks of 30–45 minutes.',
};

const schema = (n: number): Anthropic.Messages.Tool.InputSchema => ({
  type: 'object',
  properties: {
    projects: {
      type: 'array',
      minItems: n,
      maxItems: n,
      items: {
        type: 'object',
        properties: {
          unitNumber: { type: 'integer' },
          projectTitle: { type: 'string' },
          steps: { type: 'array', minItems: 3, maxItems: 5, items: { type: 'string' } },
          materials: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string' } },
          outcome: { type: 'string' },
          adultNeeded: { type: 'boolean' },
        },
        required: ['unitNumber', 'projectTitle', 'steps', 'materials', 'outcome', 'adultNeeded'],
      },
    },
  },
  required: ['projects'],
});
const geminiSchema = (n: number) => ({
  type: Type.OBJECT,
  properties: {
    projects: {
      type: Type.ARRAY,
      minItems: String(n),
      maxItems: String(n),
      items: {
        type: Type.OBJECT,
        properties: {
          unitNumber: { type: Type.INTEGER },
          projectTitle: { type: Type.STRING },
          steps: { type: Type.ARRAY, items: { type: Type.STRING } },
          materials: { type: Type.ARRAY, items: { type: Type.STRING } },
          outcome: { type: Type.STRING },
          adultNeeded: { type: Type.BOOLEAN },
        },
        required: ['unitNumber', 'projectTitle', 'steps', 'materials', 'outcome', 'adultNeeded'],
      },
    },
  },
  required: ['projects'],
});

function prompt(code: string, batch: MarathiUnit[]): string {
  const units = batch
    .map((u) => `Unit ${u.unitNumber} (Class ${u.classNumber} book): ${u.items.map((i) => i.title).join(' · ')}`)
    .join('\n');
  return `A child in an English-medium homeschooling family in Mumbai is learning Marathi as a second language.
Level: ${LEVEL_NOTE[code]}
The child follows the Maharashtra Balbharati second-language Marathi books. These are the lesson titles of the units below (you only see the titles, not the book):
${units}

For EACH unit, write one weekend project the child does at home with the family that practises that unit's Marathi:
- projectTitle: in English, max 10 words; it may include one or two Marathi words in Devanagari (e.g. "Make a फळे (fruits) picture dictionary").
- steps: 3–5 short steps in simple English for the parent and child. Use Marathi words/sentences (Devanagari) for what the child says, reads or writes.
- materials: low-cost things found at home.
- outcome: what the child shows or says at the end, in one sentence.
- adultNeeded: true when the project uses scissors, a knife, cooking, heat, or going outside; otherwise false.
Rules: do not quote or reproduce the textbook; build on the topic in the title (letters → find, trace, say words with those letters; a poem → recite, act, draw; a story → retell with puppets; a letter/diary → write your own). Fit the child's age. Keep it fun and doable in 30–60 minutes.`;
}

async function main() {
  const force = process.argv.includes('--force');
  const codes = process.argv.slice(2).filter((a) => /^[ABC]111$/.test(a));
  if (!isAiConfigured()) throw new Error('No AI provider is configured (set ANTHROPIC_API_KEY).');
  const existing: ProjectDraft[] = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
  const byKey = new Map(existing.map((d) => [d.key, d]));
  const units = buildUnits().filter((u) => !codes.length || codes.includes(u.code));

  for (const code of [...new Set(units.map((u) => u.code))]) {
    const todo = units.filter((u) => u.code === code && (force || !byKey.has(unitKey(u))));
    for (let i = 0; i < todo.length; i += BATCH) {
      const batch = todo.slice(i, i + BATCH);
      const answer = await requestStructured({
        label: 'marathi projects',
        system: 'You design safe, joyful, age-appropriate home learning projects for Indian children learning Marathi. You never reproduce textbook content.',
        prompt: prompt(code, batch),
        maxOutputTokens: 8000,
        toolName: 'save_projects',
        toolDescription: `Save exactly ${batch.length} projects, one per unit.`,
        jsonSchema: schema(batch.length),
        geminiSchema: geminiSchema(batch.length),
        isComplete: (p) => Array.isArray(p.projects) && (p.projects as unknown[]).length >= batch.length,
      });
      if (!answer) {
        console.error(`${code}: no answer for units ${batch.map((u) => u.unitNumber).join(',')}; skipped (run again).`);
        continue;
      }
      const list = answer.parsed.projects as Record<string, unknown>[];
      batch.forEach((u, idx) => {
        const p = list.find((x) => Number(x.unitNumber) === u.unitNumber) ?? list[idx];
        const draft: ProjectDraft = {
          key: unitKey(u),
          code,
          unitNumber: u.unitNumber,
          classNumber: u.classNumber,
          lessons: u.items.map((it) => it.title),
          projectTitle: String(p.projectTitle ?? '').trim(),
          steps: (Array.isArray(p.steps) ? p.steps : []).map(String),
          materials: (Array.isArray(p.materials) ? p.materials : []).map(String),
          outcome: String(p.outcome ?? '').trim(),
          adultNeeded: p.adultNeeded === true,
          provider: answer.provider,
          generatedAt: new Date().toISOString(),
          reviewed: false,
        };
        byKey.set(draft.key, draft);
      });
      console.log(`${code}: units ${batch[0].unitNumber}–${batch[batch.length - 1].unitNumber} drafted (${answer.provider})`);
      fs.writeFileSync(OUT, JSON.stringify([...byKey.values()].sort((a, b) => a.code.localeCompare(b.code) || a.unitNumber - b.unitNumber), null, 2));
    }
  }
  console.log(`drafts: ${byKey.size} → ${path.relative(process.cwd(), OUT)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
