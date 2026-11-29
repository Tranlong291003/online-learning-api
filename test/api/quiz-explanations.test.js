const test = require('node:test');
const assert = require('node:assert/strict');
const { createPoolMock, loadApp } = require('../helpers/apiTestUtils');

const question = { question_id: 1, question: 'Hàm trong JavaScript thường được dùng để làm gì?', options: JSON.stringify(['Đóng gói logic có thể gọi lại', 'Tạo khóa ngoại', 'Quản lý ổ đĩa']), correct_index: 0 };
function rows(answer) {
  return [{ rows: [{ quiz_id: 1, user_uid: 'student', answers: JSON.stringify({ 1: answer }), score: 0 }] }, { rows: [question] }];
}
function provider(create) {
  return { OpenAI: class { constructor() { this.chat = { completions: { create } }; } } };
}
async function setup(create, responses = rows(1)) {
  loadApp({ poolMock: createPoolMock(responses), openai: provider(create) });
  const handler = require('../../src/controllers/quizResults/getQuizResultById');
  return async (id) => {
    let code = 200, body;
    const res = { status(value) { code = value; return this; }, json(value) { body = value; return this; } };
    await handler({ params: { result_id: String(id) }, query: {}, user: { uid: 'student', role: 'user' } }, res);
    return { code, body };
  };
}

test('explanations use each attempt answer and cache separately', async () => {
  const prompts = [];
  const readResult = await setup(async (request) => {
    prompts.push(request.messages[0].content);
    assert.equal(request.stream, false);
    assert.equal(request.max_tokens, 500);
    return { choices: [{ message: { content: `Giải thích ${prompts.length}` }, finish_reason: 'stop' }], usage: { completion_tokens: 12 } };
  }, [...rows(1), ...rows(2), ...rows(1)]);
  {
    const read = async (id) => (await readResult(id)).body.data.questions[0];
    const first = await read(10), second = await read(11), again = await read(10);
    assert.equal(first.explanation, 'Giải thích 1');
    assert.equal(second.explanation, 'Giải thích 2');
    assert.equal(again.explanation, first.explanation);
    assert.equal(first.explanation_status, 'available');
    assert.match(prompts[0], /"correct_answer":"Đóng gói logic có thể gọi lại"/);
    assert.match(prompts[0], /Không nhắc lại câu hỏi/);
    assert.doesNotMatch(prompts[0], /learner_answer|Tạo khóa ngoại/);
    assert.equal(prompts.length, 2);
  }
});

for (const [name, create] of [
  ['empty', async () => ({ choices: [{ message: { content: '  ' }, finish_reason: 'stop' }] })],
  ['truncated', async () => ({ choices: [{ message: { content: 'Chưa xong' }, finish_reason: 'length' }] })],
  ['timeout', async () => { const e = new Error('secret'); e.name = 'APIConnectionTimeoutError'; throw e; }],
  ['provider error', async () => { const e = new Error('secret'); e.status = 401; throw e; }],
]) {
  test(`explanation ${name} keeps result available`, async () => {
    const read = await setup(create);
    {
      const { code, body } = await read(12);
      assert.equal(code, 200);
      assert.equal(body.data.questions[0].explanation, null);
      assert.equal(body.data.questions[0].explanation_status, 'unavailable');
      assert.equal(body.data.questions[0].user_answer, 1);
    }
  });
}

test('missing AI configuration is reported without breaking results', async () => {
  loadApp({ poolMock: createPoolMock(rows(1)) });
  delete process.env.AI_API_KEY;
  delete require.cache[require.resolve('../../src/config/ai.config')];
  delete require.cache[require.resolve('../../src/controllers/quizResults/getQuizResultById')];
  const handler = require('../../src/controllers/quizResults/getQuizResultById');
  let body;
  await handler({ params: { result_id: '13' }, query: {}, user: { uid: 'student', role: 'user' } }, { json(value) { body = value; return this; }, status() { return this; } });
  assert.equal(body.data.questions[0].explanation, null);
  assert.equal(body.data.questions[0].explanation_status, 'unavailable');
});
