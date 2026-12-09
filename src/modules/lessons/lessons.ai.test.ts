import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';

/**
 * The Claude path is exercised against a local mock of the Anthropic Messages API (the SDK honours
 * ANTHROPIC_BASE_URL). env is read when the module first loads, so the AI module is imported only
 * after the mock server and keys are set up. No real network calls are made.
 */
type Ai = typeof import('./lessons.ai');

const requests: Record<string, unknown>[] = [];
let responses: { status: number; body: unknown }[] = [];
let server: http.Server;
let ai: Ai;

const completeTest = {
  mcqQuestions: Array.from({ length: 20 }, (_, i) => ({
    questionNumber: i + 1,
    question: `Q${i + 1}. Who stopped Pandit Alopideen's carts on the bridge?`,
    options: ['Banshidhar', 'Alopideen', 'The king', 'A farmer'],
    correctOptionIndex: 0,
    explanation: 'Munshi Banshidhar stopped the carts on the Yamuna bridge.',
  })),
  writtenQuestions: Array.from({ length: 10 }, (_, i) => ({
    questionNumber: 21 + i,
    prompt: 'What advice did Banshidhar\'s father give him?',
    hintOrGuideline: 'Write 2–3 sentences.',
    modelAnswer: 'To find a job with extra income because the family was poor.',
    expectedKeywords: ['father', 'job', 'income', 'poor'],
  })),
};

const toolMessage = (input: unknown, stop = 'tool_use') => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-haiku-5-5',
  content: [{ type: 'tool_use', id: 'toolu_1', name: 'save_lesson_test', input }],
  stop_reason: stop,
  stop_sequence: null,
  usage: { input_tokens: 100, output_tokens: 100 },
});

before(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      requests.push({
        path: req.url,
        auth: req.headers['x-api-key'] ?? req.headers.authorization,
        workspace: req.headers['anthropic-workspace-id'],
        body: JSON.parse(raw || '{}'),
      });
      const next = responses.shift() ?? { status: 500, body: { type: 'error', error: { type: 'api_error', message: 'no mock response' } } };
      res.writeHead(next.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.ANTHROPIC_API_KEY = 'test-anthropic-key';
  process.env.ANTHROPIC_MODEL = 'claude-haiku-5-5';
  process.env.ANTHROPIC_WORKSPACE_ID = 'wrkspc_test';
  process.env.GEMINI_API_KEY = '';
  process.env.AI_PROVIDER = 'auto';
  ai = await import('./lessons.ai');
});

after(() => server.close());

const testParams = {
  stageCode: 'LEVEL_B' as const,
  subjectCode: 'B101',
  subjectName: 'Hindi',
  lessonNumber: 2,
  lessonTitle: 'Hindi B101 · Lesson 2: नमक का दारोगा',
  setNumber: 1,
  excludedQuestionStems: [],
  lessonContent: 'Lesson title: नमक का दारोगा\n\nLesson text from the NIOS book:\n"""मुंशी बंशीधर…"""',
  lessonLanguage: 'hi' as const,
};

describe('provider order', () => {
  test('auto prefers Claude when configured, with Gemini as the fallback', () => {
    assert.deepEqual(ai.aiProviderOrder('auto', () => true), ['claude', 'gemini']);
    assert.deepEqual(ai.aiProviderOrder('auto', (p) => p === 'gemini'), ['gemini']);
    assert.deepEqual(ai.aiProviderOrder('gemini', () => true), ['gemini', 'claude']);
    assert.deepEqual(ai.aiProviderOrder('claude', (p) => p === 'claude'), ['claude']);
    assert.deepEqual(ai.aiProviderOrder('auto', () => false), []);
  });
});

describe('prompt', () => {
  test('carries the lesson content, its rules and the Hindi instruction', () => {
    const prompt = ai.buildLessonTestPrompt(testParams);
    assert.match(prompt, /LESSON CONTENT \(from the official NIOS book/);
    assert.match(prompt, /मुंशी बंशीधर/);
    assert.match(prompt, /Do not ask about anything that is not in the lesson content/);
    assert.match(prompt, /simple Hindi \(Devanagari script\)/);
    assert.doesNotMatch(ai.buildLessonTestPrompt({ ...testParams, lessonContent: undefined, lessonLanguage: 'en' }), /LESSON CONTENT/);
  });
});

describe('Claude lesson test generation (mock API)', () => {
  test('sends a forced tool call with the exact schema and returns the normalised paper; retries an overload', async () => {
    requests.length = 0;
    responses = [
      { status: 529, body: { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } } },
      { status: 200, body: toolMessage(completeTest) },
    ];
    const paper = await ai.generateLessonTestWithAi(testParams);
    assert.ok(paper, 'paper returned');
    assert.equal(paper.provider, 'claude');
    assert.equal(paper.mcqQuestions.length, 20);
    assert.equal(paper.writtenQuestions.length, 10);
    assert.equal(paper.mcqQuestions[0].question, "Q1. Who stopped Pandit Alopideen's carts on the bridge?");
    assert.equal(paper.mcqQuestions[0].id, 'mcq-1-set1');
    assert.equal(paper.writtenQuestions[0].questionNumber, 21);
    assert.equal(paper.writtenQuestions[0].maxMarks, 2);

    assert.equal(requests.length, 2, 'one retry after the overload');
    const sent = requests[1] as { path: string; auth: string; workspace: string; body: Record<string, any> };
    assert.equal(sent.workspace, 'wrkspc_test', 'workspace header sent when ANTHROPIC_WORKSPACE_ID is set');
    assert.equal(sent.path, '/v1/messages');
    assert.match(sent.auth, /test-anthropic-key$/); // the SDK sends the key as a Bearer token
    assert.equal(sent.body.model, 'claude-haiku-5-5');
    assert.deepEqual(sent.body.tool_choice, { type: 'tool', name: 'save_lesson_test' });
    assert.equal(sent.body.tools[0].input_schema.properties.mcqQuestions.minItems, 20);
    assert.equal(sent.body.tools[0].input_schema.properties.writtenQuestions.maxItems, 10);
    assert.match(sent.body.messages[0].content, /नमक का दारोगा/);
    assert.match(sent.body.system, /NIOS/);
  });

  test('retries an incomplete answer, then succeeds', async () => {
    requests.length = 0;
    responses = [
      { status: 200, body: toolMessage({ mcqQuestions: completeTest.mcqQuestions.slice(0, 3), writtenQuestions: [] }) },
      { status: 200, body: toolMessage(completeTest) },
    ];
    const paper = await ai.generateLessonTestWithAi(testParams);
    assert.equal(paper?.provider, 'claude');
    assert.equal(requests.length, 2);
  });

  test('a non-retryable error (bad key) falls back to the NIOS engine without retrying', async () => {
    requests.length = 0;
    responses = [{ status: 401, body: { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } } }];
    const paper = await ai.generateLessonTestWithAi(testParams);
    assert.equal(paper, null);
    assert.equal(requests.length, 1);
  });

  test('written-answer evaluation goes through Claude too', async () => {
    requests.length = 0;
    responses = [
      {
        status: 200,
        body: {
          ...toolMessage({
            evaluatedWritten: [{ questionId: 'written-21-set1', questionNumber: 21, marksAwarded: 1.5, evaluatorFeedback: 'अच्छा उत्तर!' }],
            overallFeedback: 'Well done.',
          }),
          content: [
            {
              type: 'tool_use',
              id: 'toolu_2',
              name: 'save_evaluation',
              input: {
                evaluatedWritten: [{ questionId: 'written-21-set1', questionNumber: 21, marksAwarded: 1.5, evaluatorFeedback: 'अच्छा उत्तर!' }],
                overallFeedback: 'Well done.',
              },
            },
          ],
        },
      },
    ];
    const result = await ai.evaluateWrittenAnswersWithAi({
      stageCode: 'LEVEL_B',
      subjectName: 'Hindi',
      lessonTitle: 'नमक का दारोगा',
      writtenQuestions: [
        { id: 'written-21-set1', questionNumber: 21, prompt: 'Q21. …', hintOrGuideline: '', modelAnswer: '…', expectedKeywords: [], maxMarks: 2 },
      ],
      writtenResponses: { 'written-21-set1': 'पिताजी ने ऊपरी आमदनी वाली नौकरी ढूँढने को कहा।' },
    });
    assert.equal(result?.evaluatedWritten[0].marksAwarded, 1.5);
    assert.equal((requests[0] as { body: Record<string, any> }).body.tool_choice.name, 'save_evaluation');
  });
});
