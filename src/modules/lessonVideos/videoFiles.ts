/**
 * Maps local lesson video file names to NIOS subject codes and lesson numbers.
 *
 *   LevelA_ComputerSkills_Ch1_Introduction_to_Computers.mp4   -> A104, lesson 1, kid
 *   LevelA_EVS_Ch10_Transport_and_Communication_Child.mp4     -> A102, lesson 10, kid
 *   LevelA_Maths_Ch7_Shapes_Around_Us_Remotion.mp4            -> A103, lesson 7, kid
 *   LevelC_Science_Ch3_..._Parent.mp4                         -> C105, lesson 3, parent
 *
 * The chapter number is the lesson number in the NIOS book (checked against the book's lesson count).
 * A trailing _Child / _Kid / _Remotion is a version label and is dropped from the title;
 * _Parent marks a parent video ("how to teach this lesson").
 */
import { SLM_BOOK_LESSON_COUNTS } from '../../data/niosSlmBookCatalog';

export type VideoStageCode = 'LEVEL_A' | 'LEVEL_B' | 'LEVEL_C';
export type VideoAudience = 'kid' | 'parent';

export interface ParsedLessonVideoFile {
  fileName: string;
  stageCode: VideoStageCode;
  subjectCode: string;
  lessonNumber: number;
  audience: VideoAudience;
  /** Chapter name taken from the file name, e.g. "Introduction to Computers". */
  title: string;
}

const STAGE_BY_LETTER: Record<string, VideoStageCode> = { A: 'LEVEL_A', B: 'LEVEL_B', C: 'LEVEL_C' };

/** Subject word in the file name -> NIOS code suffix, per level (Level C splits EVS into Science and Social Science). */
const SUBJECT_SUFFIX: Record<string, { levels: VideoStageCode[]; suffix: string }> = {
  hindi: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '101' },
  evs: { levels: ['LEVEL_A', 'LEVEL_B'], suffix: '102' },
  environmentalstudies: { levels: ['LEVEL_A', 'LEVEL_B'], suffix: '102' },
  socialscience: { levels: ['LEVEL_C'], suffix: '102' },
  maths: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '103' },
  math: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '103' },
  mathematics: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '103' },
  computerskills: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '104' },
  computer: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '104' },
  cs: { levels: ['LEVEL_A', 'LEVEL_B', 'LEVEL_C'], suffix: '104' },
  science: { levels: ['LEVEL_C'], suffix: '105' },
  english: { levels: ['LEVEL_C'], suffix: '109' },
};

const VERSION_LABELS = new Set(['child', 'kid', 'kids', 'remotion', 'final']);
const FILE_PATTERN = /^Level([ABC])_([A-Za-z]+)_Ch(\d{1,2})_(.+)\.(mp4|mov|m4v|mkv|webm)$/i;

export type ParseResult = { ok: true; file: ParsedLessonVideoFile } | { ok: false; fileName: string; reason: string };

export function parseLessonVideoFileName(fileName: string): ParseResult {
  const m = FILE_PATTERN.exec(fileName);
  if (!m) {
    return { ok: false, fileName, reason: 'Name does not look like Level<A|B|C>_<Subject>_Ch<N>_<Title>.mp4' };
  }
  const [, letter, subjectWord, chapter, rest] = m;
  const stageCode = STAGE_BY_LETTER[letter.toUpperCase()];
  const subject = SUBJECT_SUFFIX[subjectWord.toLowerCase()];
  if (!subject) return { ok: false, fileName, reason: `Unknown subject "${subjectWord}"` };
  if (!subject.levels.includes(stageCode)) {
    return { ok: false, fileName, reason: `"${subjectWord}" is not a Level ${letter.toUpperCase()} subject` };
  }
  const subjectCode = `${letter.toUpperCase()}${subject.suffix}`;
  const lessonNumber = Number(chapter);
  const lessonCount = SLM_BOOK_LESSON_COUNTS[stageCode]?.[subjectCode];
  if (!lessonCount) return { ok: false, fileName, reason: `No NIOS book lessons found for ${subjectCode}` };
  if (lessonNumber < 1 || lessonNumber > lessonCount) {
    return { ok: false, fileName, reason: `${subjectCode} has ${lessonCount} lessons; chapter ${lessonNumber} does not exist` };
  }

  const words = rest.split('_').filter(Boolean);
  let audience: VideoAudience = 'kid';
  const last = words[words.length - 1]?.toLowerCase();
  if (last === 'parent' || last === 'parents') {
    audience = 'parent';
    words.pop();
  } else if (last && VERSION_LABELS.has(last)) {
    words.pop();
  }
  const title = words.join(' ').trim();
  if (!title) return { ok: false, fileName, reason: 'Chapter name is missing from the file name' };

  return { ok: true, file: { fileName, stageCode, subjectCode, lessonNumber, audience, title } };
}

/** Same subject + lesson + audience appearing more than once (e.g. a _Child and a _Remotion version). */
export function findDuplicateLessons(files: ParsedLessonVideoFile[]): ParsedLessonVideoFile[][] {
  const groups = new Map<string, ParsedLessonVideoFile[]>();
  for (const f of files) {
    const key = `${f.subjectCode}|${f.lessonNumber}|${f.audience}`;
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}
