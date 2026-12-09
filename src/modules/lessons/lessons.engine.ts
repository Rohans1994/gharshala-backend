/**
 * Deterministic NIOS lesson test generator & evaluator.
 *
 * Server-side port of the pure logic in `gharshala-ui/src/engine/lessonTestEngine.ts`.
 * Used as the instant fallback whenever Gemini is not configured or fails, and as the
 * authoritative MCQ grader (MCQs are always graded by exact index match).
 */
import type {
  EvaluationResult,
  KidMcqAnswerItem,
  KidWrittenAnswerItem,
  LessonMcqQuestion,
  LessonTestDto,
  LessonWrittenQuestion,
  StageCode,
} from './lessons.types';

export function buildLessonTestKey(
  stageCode: StageCode,
  subjectCode: string,
  lessonNumber: number,
  setNumber: number,
  kidId?: string
): string {
  const cleanSub = subjectCode.trim().toUpperCase();
  const kidScope = kidId && kidId.trim() ? `${kidId.trim()}::` : '';
  return `${kidScope}${stageCode}::${cleanSub}::L${Math.max(1, lessonNumber)}::SET${Math.max(1, setNumber)}`;
}

export function buildChapterCompletionKey(
  kidId: string,
  stageCode: StageCode,
  subjectCode: string,
  lessonNumber: number
): string {
  return `${(kidId || 'default').trim()}::${stageCode}::${subjectCode.trim().toUpperCase()}::L${lessonNumber}`;
}

function parseLessonTopicDetails(
  lessonTitle: string,
  subjectName: string
): { coreTopic: string; subTopics: string[]; keywords: string[] } {
  const afterColon = lessonTitle.includes(':')
    ? lessonTitle.split(':').slice(1).join(':').trim()
    : lessonTitle.replace(/^.*Lesson\s*\d+\s*[·:-]?\s*/i, '').trim();

  const coreTopic = afterColon || lessonTitle || subjectName;

  const rawParts = coreTopic
    .split(/[,&+/—–-]+/)
    .map((s) => s.replace(/[()]/g, '').trim())
    .filter((s) => s.length >= 3);

  const subTopics =
    rawParts.length >= 2
      ? rawParts
      : [
          coreTopic,
          `Core concepts of ${coreTopic}`,
          `Practical applications of ${coreTopic}`,
          `Real-life examples in ${subjectName}`,
        ];

  const stopWords = new Set([
    'the', 'and', 'for', 'with', 'from', 'into', 'without', 'around', 'using',
    'lesson', 'basic', 'introduction', 'part', 'types',
  ]);

  const wordTokens = coreTopic
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopWords.has(w));

  const uniqueKeywords = Array.from(new Set(wordTokens));
  if (uniqueKeywords.length < 4) {
    uniqueKeywords.push('example', 'understand', 'concept', 'practice', 'daily');
  }

  return { coreTopic, subTopics, keywords: uniqueKeywords.slice(0, 12) };
}

/** Builds 20 MCQs + 10 written questions tailored to the lesson and set number. */
export function buildDeterministicLessonTestPaper(params: {
  stageCode: StageCode;
  subjectCode: string;
  subjectName: string;
  lessonNumber: number;
  lessonTitle: string;
  setNumber: number;
  /** The lesson's own sections / objectives from the NIOS book, used instead of title fragments. */
  lessonSubTopics?: string[];
}): { mcqQuestions: LessonMcqQuestion[]; writtenQuestions: LessonWrittenQuestion[] } {
  const { stageCode, subjectName, lessonNumber, lessonTitle } = params;
  const setNumber = params.setNumber || 1;

  const parsed = parseLessonTopicDetails(lessonTitle, subjectName);
  const { coreTopic, keywords } = parsed;
  const subTopics =
    params.lessonSubTopics && params.lessonSubTopics.length >= 2 ? params.lessonSubTopics : parsed.subTopics;

  const stageAgeLabel =
    stageCode === 'LEVEL_A'
      ? 'OBE Level A (Classes 1–3)'
      : stageCode === 'LEVEL_B'
        ? 'OBE Level B (Classes 4–5)'
        : stageCode === 'LEVEL_C'
          ? 'OBE Level C (Classes 6–8)'
          : 'NIOS Secondary Class 10';

  const setVariantTag = setNumber > 1 ? ` (Set #${setNumber})` : '';

  const mcqTemplates: {
    stem: (subTopic: string) => string;
    correct: (subTopic: string) => string;
    distractors: (subTopic: string) => [string, string, string];
    explanation: (subTopic: string) => string;
  }[] = [
    {
      stem: (st) =>
        `In Lesson ${lessonNumber} (${coreTopic})${setVariantTag}, what is the primary purpose of studying "${st}"?`,
      correct: (st) =>
        `To understand how ${st.toLowerCase()} works in ${subjectName} and apply it in daily life`,
      distractors: (st) => [
        `To memorize unrelated dates without understanding ${st.toLowerCase()}`,
        `To skip practical observation of ${st.toLowerCase()}`,
        `To replace all other lessons in ${subjectName}`,
      ],
      explanation: (st) =>
        `NIOS Self-Learning Material emphasizes understanding ${st.toLowerCase()} conceptually and applying it to real-world situations.`,
    },
    {
      stem: (st) =>
        `Which of the following best describes a key feature of "${st}" covered in ${subjectName} Lesson ${lessonNumber}${setVariantTag}?`,
      correct: () =>
        `It follows clear rules, observable patterns, and practical steps related to ${coreTopic}`,
      distractors: () => [
        `It has no connection to ${coreTopic} or real-world examples`,
        `It can only be studied inside a university laboratory`,
        `It never follows any logical sequence or pattern`,
      ],
      explanation: (st) =>
        `In ${stageAgeLabel}, "${st}" is taught through observable patterns and step-by-step reasoning.`,
    },
    {
      stem: (st) =>
        `When practicing "${st}" at home under ${stageAgeLabel}${setVariantTag}, which approach gives the most accurate result?`,
      correct: (st) =>
        `Carefully observing the steps of ${st.toLowerCase()} and verifying each stage with an example`,
      distractors: () => [
        `Guessing the final answer without checking intermediate steps`,
        `Skipping the examples given in the NIOS lesson`,
        `Writing an answer without reading the problem statement`,
      ],
      explanation: (st) =>
        `Step-by-step verification ensures accuracy when working with ${st.toLowerCase()}.`,
    },
    {
      stem: (st) =>
        `Which everyday activity in a household or neighbourhood directly connects to "${st}" from Lesson ${lessonNumber}${setVariantTag}?`,
      correct: (st) =>
        `Observing and applying ${st.toLowerCase()} during practical home or community activities`,
      distractors: () => [
        `Ignoring how ${coreTopic.toLowerCase()} appears in our surroundings`,
        `Avoiding any hands-on measurement or observation`,
        `Only reading the chapter title without doing the exercises`,
      ],
      explanation: (st) =>
        `NIOS connects "${st}" directly to everyday home and neighbourhood observations.`,
    },
    {
      stem: (st) =>
        `Suppose a learner makes a mistake while working on "${st}"${setVariantTag}. What is the best corrective step according to Lesson ${lessonNumber}?`,
      correct: (st) =>
        `Review the fundamental rule of ${st.toLowerCase()} and re-work the problem step by step`,
      distractors: () => [
        `Leave the question blank permanently`,
        `Erase the question title instead of checking the concept`,
        `Copy an unrelated answer from another subject`,
      ],
      explanation: (st) =>
        `Reviewing the core principle of ${st.toLowerCase()} helps identify and fix errors systematically.`,
    },
  ];

  const mcqQuestions: LessonMcqQuestion[] = Array.from({ length: 20 }, (_, i) => {
    const qNum = i + 1;
    const subTopic = subTopics[(i + (setNumber - 1) * 2) % subTopics.length];
    const tpl = mcqTemplates[(i + setNumber - 1) % mcqTemplates.length];

    const correctText = tpl.correct(subTopic);
    const [d1, d2, d3] = tpl.distractors(subTopic);

    const correctIndex = (qNum + setNumber * 3) % 4;
    const rawOptions: string[] = [d1, d2, d3];
    rawOptions.splice(correctIndex, 0, correctText);

    return {
      id: `mcq-${qNum}-set${setNumber}`,
      questionNumber: qNum,
      question: `Q${qNum}. ${tpl.stem(subTopic)}`,
      options: [rawOptions[0], rawOptions[1], rawOptions[2], rawOptions[3]],
      correctOptionIndex: correctIndex,
      explanation: tpl.explanation(subTopic),
      marks: 1,
    };
  });

  const writtenPromptsBase: {
    prompt: (st: string) => string;
    guideline: string;
    model: (st: string) => string;
  }[] = [
    {
      prompt: (st) =>
        `In your own words, explain what "${st}" means in Lesson ${lessonNumber} (${coreTopic}) and why you feel it is important.`,
      guideline: 'Write 2–4 sentences explaining the main idea in your own words and why it matters.',
      model: (st) =>
        `"${st}" is a core part of ${coreTopic} in ${subjectName}. It helps us understand how concepts work in real life and solve practical problems accurately.`,
    },
    {
      prompt: (st) =>
        `Give one real-life example from your home, kitchen, or neighbourhood where you have seen or used "${st}".`,
      guideline: 'Share a personal observation or example from your daily routine at home or outdoors.',
      model: (st) =>
        `We can observe "${st}" in everyday home activities when we measure, organize, observe nature, or communicate clearly with family members.`,
    },
    {
      prompt: (st) =>
        `What was the most interesting or surprising thing you learned about "${st}" in this lesson? Write what you feel.`,
      guideline: 'Describe what stood out to you the most and how it changed your understanding.',
      model: (st) =>
        `The most interesting part of "${st}" is seeing how simple rules and observations connect to larger patterns in ${coreTopic}.`,
    },
    {
      prompt: (st) =>
        `If you had to teach "${st}" to a younger friend or sibling, how would you explain it simply step by step?`,
      guideline: 'Break the idea into 2 or 3 simple, friendly steps as if you are the teacher.',
      model: (st) =>
        `First, I would show a simple object or picture related to ${st}. Second, I would explain the main rule of ${coreTopic}, and finally we would try one small example together.`,
    },
    {
      prompt: (st) => `How does "${st}" connect to other topics you have studied in ${subjectName}?`,
      guideline: 'Mention how this topic builds on earlier lessons or helps with future chapters.',
      model: (st) =>
        `"${st}" builds upon the foundational concepts of ${subjectName} and prepares us to solve more advanced problems in ${coreTopic}.`,
    },
    {
      prompt: (st) =>
        `Describe a small hands-on activity or project you could do at home to test or demonstrate "${st}".`,
      guideline: 'Describe simple household materials or steps you would use to demonstrate this concept.',
      model: (st) =>
        `We can create a simple chart, notebook log, or hands-on demonstration using everyday items at home to observe "${st}" in action.`,
    },
    {
      prompt: (st) =>
        `Which part of "${st}" in Lesson ${lessonNumber} did you find easiest, and which part do you feel needs more practice?`,
      guideline: 'Reflect honestly on your strengths and any area you would like to practice more.',
      model: (st) =>
        `Understanding the basic definition of "${st}" was straightforward, while applying it to multi-step examples in ${coreTopic} becomes easier with regular practice.`,
    },
    {
      prompt: (st) => `Why do you think the NIOS curriculum includes "${st}" for learners in ${stageAgeLabel}?`,
      guideline: 'Think about how this skill helps you grow independent and capable in everyday life.',
      model: (st) =>
        `NIOS includes "${st}" so learners develop practical life skills, logical thinking, and real-world awareness alongside academic knowledge.`,
    },
    {
      prompt: (st) => `Write two key rules, facts, or takeaways that everyone should remember about "${st}".`,
      guideline: 'List two important points from Lesson ' + lessonNumber + ' in your own words.',
      model: (st) =>
        `First, "${st}" follows clear principles within ${coreTopic}. Second, practicing it regularly with real examples builds lasting confidence.`,
    },
    {
      prompt: (st) =>
        `Imagine a situation where someone does not understand "${st}". What difficulty might they face in daily life, and how can this lesson help them?`,
      guideline: 'Explain the practical benefit of knowing this lesson in real-world situations.',
      model: (st) =>
        `Without understanding "${st}", a person might make avoidable mistakes when dealing with ${coreTopic}. This lesson gives clear steps to handle such situations confidently.`,
    },
  ];

  const writtenQuestions: LessonWrittenQuestion[] = Array.from({ length: 10 }, (_, idx) => {
    const qNum = 21 + idx;
    const subTopic = subTopics[(idx + setNumber) % subTopics.length];
    const base = writtenPromptsBase[(idx + setNumber - 1) % writtenPromptsBase.length];

    const topicWords = subTopic
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4);

    const mergedKeywords = Array.from(new Set([...topicWords, ...keywords.slice(0, 6)])).slice(0, 8);

    return {
      id: `written-${qNum}-set${setNumber}`,
      questionNumber: qNum,
      prompt: `Q${qNum}. ${base.prompt(subTopic)}${setVariantTag}`,
      hintOrGuideline: base.guideline,
      modelAnswer: base.model(subTopic),
      expectedKeywords: mergedKeywords,
      maxMarks: 2,
    };
  });

  return { mcqQuestions, writtenQuestions };
}

export function computeGradeAndSummary(
  percentage: number,
  lessonTitle: string
): { grade: string; overallFeedback: string } {
  if (percentage >= 90) {
    return {
      grade: 'A+ (Outstanding)',
      overallFeedback: `Outstanding mastery of ${lessonTitle}! Both your multiple-choice accuracy and written reflections show deep conceptual clarity.`,
    };
  }
  if (percentage >= 75) {
    return {
      grade: 'A (Very Good)',
      overallFeedback: `Strong performance on ${lessonTitle}. You understood the core concepts well and expressed thoughtful written answers.`,
    };
  }
  if (percentage >= 60) {
    return {
      grade: 'B (Good Progress)',
      overallFeedback: `Good effort on ${lessonTitle}. Review the highlighted MCQ explanations and model written answers to strengthen a few areas.`,
    };
  }
  if (percentage >= 45) {
    return {
      grade: 'C (Developing)',
      overallFeedback: `You have a foundational start on ${lessonTitle}. Re-read the NIOS lesson notes and try a Retest to boost your confidence.`,
    };
  }
  return {
    grade: 'Needs Practice',
    overallFeedback: `This lesson needs a calm revision session together. Review the answer key below and take a Retest when ready!`,
  };
}

const REFLECTIVE_SIGNALS = [
  'because', 'example', 'feel', 'think', 'learned', 'important', 'helps',
  'home', 'daily', 'first', 'second', 'when', 'understand',
];

/** Grades MCQs by exact index match and written answers by a length/keyword rubric. */
export function evaluateTestAttemptDeterministically(params: {
  test: Pick<LessonTestDto, 'mcqQuestions' | 'writtenQuestions' | 'totalMarks' | 'lessonTitle'>;
  selectedMcqOptions: Record<string, number | null>;
  writtenResponses: Record<string, string>;
}): EvaluationResult {
  const { test, selectedMcqOptions, writtenResponses } = params;

  let mcqScore = 0;
  const mcqAnswers: KidMcqAnswerItem[] = test.mcqQuestions.map((q) => {
    const raw = selectedMcqOptions[q.id];
    const selected = typeof raw === 'number' ? raw : null;
    const isCorrect = selected !== null && selected === q.correctOptionIndex;
    const marksAwarded = isCorrect ? q.marks : 0;
    mcqScore += marksAwarded;
    return {
      questionId: q.id,
      questionNumber: q.questionNumber,
      selectedOptionIndex: selected,
      correctOptionIndex: q.correctOptionIndex,
      isCorrect,
      marksAwarded,
      maxMarks: q.marks,
    };
  });

  let writtenScore = 0;
  const writtenAnswers: KidWrittenAnswerItem[] = test.writtenQuestions.map((wq) => {
    const rawText = (writtenResponses[wq.id] || '').trim();
    const lowerText = rawText.toLowerCase();
    const wordCount = rawText ? rawText.split(/\s+/).filter((w) => w.length > 0).length : 0;

    const matchedKeywords = (wq.expectedKeywords || []).filter((kw) =>
      lowerText.includes(kw.toLowerCase())
    );
    const reflectiveSignals = REFLECTIVE_SIGNALS.filter((sig) => lowerText.includes(sig));

    let marksAwarded = 0;
    let evaluatorFeedback = '';

    if (wordCount === 0) {
      marksAwarded = 0;
      evaluatorFeedback =
        'No written response submitted. Read the model answer below and share what you feel in your next attempt.';
    } else if (wordCount < 5) {
      marksAwarded = 0.5;
      evaluatorFeedback =
        'Good start, but the answer is very brief. Try writing 2–3 full sentences with an example to earn full marks.';
    } else if (
      wordCount >= 12 &&
      (matchedKeywords.length >= 2 || (matchedKeywords.length >= 1 && reflectiveSignals.length >= 1))
    ) {
      marksAwarded = wq.maxMarks;
      evaluatorFeedback =
        'Well-expressed answer! You explained the lesson concept clearly in your own words with thoughtful reasoning.';
    } else if (wordCount >= 8 && (matchedKeywords.length >= 1 || reflectiveSignals.length >= 1)) {
      marksAwarded = 1.5;
      evaluatorFeedback =
        'Good understanding shown in your own words. Including one more specific lesson detail or example will make it a 2/2 response.';
    } else {
      marksAwarded = 1.0;
      evaluatorFeedback =
        'You shared your thoughts clearly. Connect your answer more closely to the key terms from this lesson for full marks.';
    }

    writtenScore += marksAwarded;

    return {
      questionId: wq.id,
      questionNumber: wq.questionNumber,
      writtenResponse: rawText,
      matchedKeywords,
      marksAwarded,
      maxMarks: wq.maxMarks,
      evaluatorFeedback,
      modelAnswer: wq.modelAnswer,
    };
  });

  mcqScore = Math.round(mcqScore * 10) / 10;
  writtenScore = Math.round(writtenScore * 10) / 10;
  const totalScore = Math.round((mcqScore + writtenScore) * 10) / 10;
  const maxScore = test.totalMarks || 40;
  const percentage = Math.round((totalScore / Math.max(1, maxScore)) * 1000) / 10;
  const { grade, overallFeedback } = computeGradeAndSummary(percentage, test.lessonTitle);

  return {
    mcqAnswers,
    writtenAnswers,
    mcqScore,
    writtenScore,
    totalScore,
    maxScore,
    percentage,
    grade,
    overallFeedback,
  };
}

/**
 * Merges Gemini's per-question written marks into a deterministic result
 * (same rules as the original client-side `evaluateLessonTestViaApiOrFallback`).
 */
export function mergeAiWrittenEvaluation(
  base: EvaluationResult,
  lessonTitle: string,
  ai: {
    evaluatedWritten: { questionId?: string; questionNumber?: number; marksAwarded?: number; evaluatorFeedback?: string }[];
    overallFeedback?: string;
  }
): EvaluationResult {
  let updatedWrittenScore = 0;
  const mergedWritten = base.writtenAnswers.map((item) => {
    const match = ai.evaluatedWritten.find(
      (e) => e.questionId === item.questionId || Number(e.questionNumber) === item.questionNumber
    );
    if (match && item.writtenResponse.trim().length > 0) {
      const rawMarks = Number(match.marksAwarded ?? item.marksAwarded);
      const clampedMarks = Math.max(
        0,
        Math.min(item.maxMarks, Math.round((Number.isFinite(rawMarks) ? rawMarks : item.marksAwarded) * 2) / 2)
      );
      updatedWrittenScore += clampedMarks;
      return {
        ...item,
        marksAwarded: clampedMarks,
        evaluatorFeedback: String(match.evaluatorFeedback || '').trim() || item.evaluatorFeedback,
      };
    }
    updatedWrittenScore += item.marksAwarded;
    return item;
  });

  updatedWrittenScore = Math.round(updatedWrittenScore * 10) / 10;
  const totalScore = Math.round((base.mcqScore + updatedWrittenScore) * 10) / 10;
  const percentage = Math.round((totalScore / Math.max(1, base.maxScore)) * 1000) / 10;
  const { grade, overallFeedback } = computeGradeAndSummary(percentage, lessonTitle);

  return {
    ...base,
    writtenAnswers: mergedWritten,
    writtenScore: updatedWrittenScore,
    totalScore,
    percentage,
    grade,
    overallFeedback: String(ai.overallFeedback || '').trim() || overallFeedback,
  };
}
