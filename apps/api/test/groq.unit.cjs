const assert = require('node:assert/strict');
const test = require('node:test');
const { GroqService } = require('../dist/catalog/groq.service');

const candidate = {
  id: '7',
  name: 'Áo mẫu',
  price: '200000.00',
  colors: ['Xanh'],
  sizes: ['M'],
  description: '',
};

test('Groq requests JSON, accepts only verified catalog IDs and approved advice, and fails closed', async (t) => {
  const before = process.env.GROQ_API_KEY;
  process.env.GROQ_API_KEY = 'unit-test-key';
  t.after(() => {
    if (before === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = before;
  });
  let reply = { productIds: ['7', '7'], advice: 'office', price: '1.00' };
  let status = 200;
  const call = t.mock.method(global, 'fetch', async (url, input) => {
    assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions');
    assert.equal(input.headers.Authorization, 'Bearer unit-test-key');
    assert.equal(input.redirect, 'error');
    const request = JSON.parse(input.body);
    assert.deepEqual(request.response_format, { type: 'json_object' });
    assert.deepEqual(JSON.parse(request.messages[1].content).candidates, [
      candidate,
    ]);
    return Response.json(
      { choices: [{ message: { content: JSON.stringify(reply) } }] },
      { status },
    );
  });

  const service = new GroqService();
  assert.deepEqual(await service.select('Công sở', [candidate]), {
    productIds: ['7'],
    advice: 'office',
  });
  reply = { productIds: ['999'], advice: 'office' };
  assert.equal(await service.select('Công sở', [candidate]), undefined);
  reply = { productIds: [], advice: 'office' };
  assert.equal(await service.select('Công sở', [candidate]), undefined);
  status = 429;
  assert.equal(await service.select('Công sở', [candidate]), undefined);
  delete process.env.GROQ_API_KEY;
  assert.equal(await service.select('Công sở', [candidate]), undefined);
  assert.equal(call.mock.callCount(), 4);
});
