const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { createServer } = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rmdir, unlink, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { test } = require('node:test');
const { PNG } = require('pngjs');
const { FashnColabProvider } = require('../dist/tryon/fashn-colab.provider');

async function freePort() {
  const probe = createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address();
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test('FASHN gateway checks token, lease, bytes, retries and sequential jobs', async (t) => {
  const port = await freePort();
  const token = randomBytes(32).toString('base64url');
  Object.assign(process.env, { TRYON_PROVIDER: 'fashn-colab-dev', TRYON_ENABLED: 'true',
    TRYON_WORKER_TOKEN: token, TRYON_GATEWAY_PORT: String(port) });
  const provider = new FashnColabProvider();
  await provider.onModuleInit();
  t.after(() => provider.onModuleDestroy());

  const png = PNG.sync.write(new PNG({ width: 2, height: 2 }));
  const picture = { bytes: png, contentType: 'image/png' };
  const headers = { Authorization: `Bearer ${token}`, 'X-Worker-Id': randomUUID() };
  const request = (path, method = 'GET', extra = {}, body) => fetch(`http://127.0.0.1:${port}/worker/v1${path}`, {
    method, headers: { ...headers, ...extra }, body,
  });
  const input = (garmentType, onProcessing) => ({ jobId: randomUUID(), onProcessing,
    personImage: { ...picture, filename: 'same.png' }, garment: { name: 'Test', color: 'White', image: picture },
    config: { garmentType, aspectRatio: '3:4' } });
  assert.equal((await request('/health', 'GET', { Authorization: 'Bearer invalid' })).status, 401);
  assert.equal((await request('/api/v1/admin')).status, 404);
  await assert.rejects(provider.generate(input('upper_body'), AbortSignal.timeout(5000)), /Offline/);
  assert.equal((await request('/heartbeat', 'POST')).status, 204);
  assert.equal((await request('/heartbeat', 'POST', { 'X-Worker-Id': randomUUID() })).status, 409);
  let processed = 0;
  const landmarkInput = input('upper_body', () => { processed += 1; });
  const handLandmarks = [Array.from({ length: 21 }, (_, index) => [1000 + index, 3000 + index])];
  landmarkInput.personImage.handLandmarks = handLandmarks;
  const first = provider.generate(landmarkInput, AbortSignal.timeout(5000));
  const second = provider.generate(input('lower_body', () => { processed += 1; }), AbortSignal.timeout(5000));
  for (const [category, result] of [['tops', first], ['bottoms', second]]) {
    const job = await (await request('/claim', 'POST')).json();
    assert.equal(job.category, category);
    assert.equal(job.photoType, 'flat-lay');
    assert.deepEqual(job.handLandmarks, category === 'tops' ? handLandmarks : undefined);
    assert.deepEqual(await (await request('/claim', 'POST')).json(), job);
    const path = `/jobs/${job.jobId}`;
    assert.equal((await request(`${path}/person`, 'GET', { 'X-Job-Lease': randomUUID() })).status, 404);
    const lease = { 'X-Job-Lease': job.lease };
    assert.deepEqual(Buffer.from(await (await request(`${path}/person`, 'GET', lease)).arrayBuffer()), png);
    const complete = () => request(`${path}/complete`, 'POST', { ...lease, 'Content-Type': 'image/png' }, png);
    assert.equal((await request(`${path}/complete`, 'POST', { ...lease, 'Content-Type': 'image/png' }, Buffer.from('bad'))).status, 422);
    assert.equal((await complete()).status, 204);
    assert.equal((await complete()).status, 204);
    assert.deepEqual(await result, [picture]);
  }
  assert.equal(processed, 2);
  const controller = new AbortController();
  const waiting = provider.generate(input('lower_body'), controller.signal);
  const expired = await (await request('/claim', 'POST')).json();
  controller.abort();
  await assert.rejects(waiting, { name: 'AbortError' });
  assert.equal((await request(`/jobs/${expired.jobId}/person`, 'GET', { 'X-Job-Lease': expired.lease })).status, 404);
  assert.equal((await request('/claim', 'POST')).status, 204);
  provider.lastSeen = Date.now() - 36_000;
  assert.deepEqual(await (await request('/health')).json(), { ready: false });
});

test('NestJS dev boots the selected FASHN gateway on a separate port', async (t) => {
  const apiPort = await freePort();
  let workerPort = await freePort();
  while (workerPort === apiPort) workerPort = await freePort();
  const token = randomBytes(32).toString('base64url');
  const scratch = await mkdtemp(join(tmpdir(), 'namzio-flat-lay-'));
  const assetsPath = join(scratch, 'assets.json');
  await writeFile(assetsPath, '[]');
  const api = spawn(process.execPath, [resolve(__dirname, '../dist/main.js')], {
    env: { ...process.env, NODE_ENV: 'test', APP_HOST: '127.0.0.1', APP_PORT: String(apiPort),
      TRYON_ENABLED: 'true', TRYON_PROVIDER: 'fashn-colab-dev', TRYON_FASHN_ASSETS: assetsPath,
      TRYON_WORKER_TOKEN: token, TRYON_GATEWAY_PORT: String(workerPort), DATABASE_URL: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  api.stdout.on('data', (chunk) => { output += chunk; });
  api.stderr.on('data', (chunk) => { output += chunk; });
  t.after(async () => {
    if (api.exitCode === null && api.signalCode === null) {
      const closed = once(api, 'exit');
      api.kill();
      await closed;
    }
    await unlink(assetsPath);
    await rmdir(scratch);
  });
  const origin = `http://127.0.0.1:${apiPort}`;
  const worker = `http://127.0.0.1:${workerPort}`;
  let response;
  for (let index = 0; index < 60; index += 1) {
    response = await fetch(`${origin}/api/v1/tryon/config`).catch(() => undefined);
    if (response?.ok || api.exitCode !== null) break;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.ok(response?.ok, output);
  const config = await response.json();
  assert.equal(config.provider, 'fashn-colab-dev');
  assert.equal(config.workerReady, false);
  assert.equal((await fetch(`${worker}/worker/v1/heartbeat`, { method: 'POST', headers: {
    Authorization: `Bearer ${token}`, 'X-Worker-Id': randomUUID(),
  } })).status, 204);
  assert.equal((await (await fetch(`${origin}/api/v1/tryon/config`)).json()).workerReady, true);
  await writeFile(assetsPath, JSON.stringify([
    { productId: '1', variantId: '2', imageId: '3', categorySlug: 'ao-thun', category: 'tops' },
  ]));
  const updated = await (await fetch(`${origin}/api/v1/tryon/config`)).json();
  assert.equal(updated.workerReady, true);
  assert.deepEqual(updated.flatLayVariants, [{ productId: '1', variantId: '2', imageId: '3', category: 'tops' }]);
  assert.equal((await fetch(`${worker}/api/v1/tryon/config`, { headers: { Authorization: `Bearer ${token}` } })).status, 404);
  assert.equal((await fetch(`${origin}/worker/v1/health`, { headers: { Authorization: `Bearer ${token}` } })).status, 404);
});
