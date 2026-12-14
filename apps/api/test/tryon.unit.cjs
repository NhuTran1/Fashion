const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');
const { NestFactory } = require('@nestjs/core');
const { PNG } = require('pngjs');

const { AppController } = require('../dist/app.controller');
const { AuthService } = require('../dist/auth/auth.service');
const { AdminWebGuard } = require('../dist/catalog/admin-web.guard');
const { LocalImageStorage } = require('../dist/catalog/image-storage');
const { DatabaseService } = require('../dist/database/database.service');
const { configureHttp } = require('../dist/http');
const { TryOnController } = require('../dist/tryon/tryon.controller');
const { TRY_ON_PROVIDER } = require('../dist/tryon/tryon-provider');
const { TryOnService } = require('../dist/tryon/tryon.service');
const { WorkerTryOnProvider } = require('../dist/tryon/worker-tryon.provider');

const CUST_1_TOKEN = `native_${'a'.repeat(43)}`;
const CUST_2_TOKEN = `native_${'b'.repeat(43)}`;
const ADMIN_WEB_TOKEN = `web_${'c'.repeat(43)}`;
const CUST_1_WEB_TOKEN = `web_${'d'.repeat(43)}`;

const SESSIONS = {
  [CUST_1_TOKEN]: {
    userId: 101n,
    user: {
      id: '101',
      email: 'c1@example.test',
      role: 'CUSTOMER',
      status: 'ACTIVE',
    },
  },
  [CUST_2_TOKEN]: {
    userId: 202n,
    user: {
      id: '202',
      email: 'c2@example.test',
      role: 'CUSTOMER',
      status: 'ACTIVE',
    },
  },
  [ADMIN_WEB_TOKEN]: {
    userId: 1n,
    user: {
      id: '1',
      email: 'admin@example.test',
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  },
};
SESSIONS[CUST_1_WEB_TOKEN] = SESSIONS[CUST_1_TOKEN];

function makeSamplePng(r = 32, g = 140, b = 82) {
  const png = new PNG({ width: 16, height: 16 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

async function startMockAiServer() {
  let failNext = false;
  let lastInferFields = {};
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyText = Buffer.concat(chunks).toString('latin1');
      if (failNext) {
        failNext = false;
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ detail: 'GPU worker busy' }));
        return;
      }
      if (req.url === '/tryon/infer') {
        lastInferFields = {
          hasBg: bodyText.includes('name="background_image"'),
          is916: bodyText.includes('9:16'),
          hasPrompt: bodyText.includes('studio lighting'),
        };
        const v0 = makeSamplePng(10, 120, 70).toString('base64');
        const v1 = makeSamplePng(160, 45, 65).toString('base64');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ images_base64: [v0, v1], mime_type: 'image/png' }),
        );
        return;
      }
      if (req.url === '/garment/extract') {
        const cleanPng = makeSamplePng(255, 255, 255).toString('base64');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ image_base64: cleanPng, mime_type: 'image/png' }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    setFailNext: (v) => {
      failNext = v;
    },
    getLastInferFields: () => lastInferFields,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function buildTestModule(tempDir, options = {}) {
  const { Module } = require('@nestjs/common');
  const authStub = {
    async requireActiveSession(token) {
      const hit = SESSIONS[token];
      if (!hit) throw new Error('Invalid test token');
      return hit;
    },
  };
  const dbStub = { client: options.db ?? {} };
  const storageStub = options.storage ?? new LocalImageStorage();

  class TestModule {}
  Module({
    controllers: [AppController, TryOnController],
    providers: [
      { provide: AuthService, useValue: authStub },
      { provide: DatabaseService, useValue: dbStub },
      { provide: LocalImageStorage, useValue: storageStub },
      AdminWebGuard,
      TryOnService,
      {
        provide: TRY_ON_PROVIDER,
        useValue: options.provider ?? new WorkerTryOnProvider(),
      },
    ],
  })(TestModule);

  process.env.TRYON_STORAGE_DIR = tempDir;
  return TestModule;
}

test('AC-14: TRYON_ENABLED=false isolates TryOn/Extract (503) while health returns 200', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tryon-off-'));
  const prevEnabled = process.env.TRYON_ENABLED;
  process.env.TRYON_ENABLED = 'false';

  const app = await NestFactory.create(buildTestModule(tempDir), {
    logger: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();

  try {
    const health = await fetch(`${baseUrl}/api/v1/health`);
    assert.equal(health.status, 200);

    const cfg = await fetch(`${baseUrl}/api/v1/tryon/config`);
    assert.equal(cfg.status, 200);
    assert.equal((await cfg.json()).enabled, false);

    const form = new FormData();
    form.append('consent', 'true');
    form.append(
      'file',
      new Blob([makeSamplePng()], { type: 'image/png' }),
      'cam.png',
    );
    const uploadRes = await fetch(`${baseUrl}/api/v1/tryon/persons`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${CUST_1_TOKEN}` },
      body: form,
    });
    assert.equal(uploadRes.status, 503);
  } finally {
    process.env.TRYON_ENABLED = prevEnabled;
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('C3.1 MOCK: Web upload consent, validation, provider contract and private results', async (t) => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tryon-capture-'));
  const prevEnv = {
    TRYON_ENABLED: process.env.TRYON_ENABLED,
    TRYON_STORAGE_DIR: process.env.TRYON_STORAGE_DIR,
    AUTH_WEB_ORIGIN: process.env.AUTH_WEB_ORIGIN,
    DATABASE_URL: process.env.DATABASE_URL,
  };
  process.env.TRYON_ENABLED = 'true';
  process.env.AUTH_WEB_ORIGIN = 'http://localhost:8081';
  process.env.DATABASE_URL = 'mysql://mock:mock@127.0.0.1:3306/test';

  const captured = makeSamplePng();
  const garment = makeSamplePng(40, 40, 40);
  const outcome = makeSamplePng(23, 85, 174);
  const calls = [];
  let release;
  const waiting = new Promise((resolve) => {
    release = resolve;
  });
  const app = await NestFactory.create(
    buildTestModule(tempDir, {
      db: {
        productVariant: {
          findFirst: async ({ where }) => {
            assert.equal(where.productId, 109n);
            assert.equal(where.id, 1023n);
            return {
              color: 'Đen',
              product: { name: 'Áo thun', images: [{ storageKey: 'tee.png' }] },
            };
          },
        },
      },
      storage: {
        read: async (key) => {
          assert.equal(key, 'tee.png');
          return { bytes: garment, contentType: 'image/png' };
        },
      },
      provider: {
        generate(input, signal) {
          calls.push({ input, signal });
          return waiting;
        },
      },
    }),
    { logger: false },
  );
  t.after(async () => {
    release([{ bytes: outcome, contentType: 'image/png' }]);
    await app.close();
    for (const [key, value] of Object.entries(prevEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(tempDir, { recursive: true, force: true });
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  const base = `${await app.getUrl()}/api/v1/tryon`;
  const { csrfToken } = require('../dist/auth/session-http');
  const cookie = { Cookie: `__Host-session=${CUST_1_WEB_TOKEN}` };
  const origin = { Origin: 'http://localhost:8081' };
  const web = {
    ...cookie,
    ...origin,
    'X-CSRF-Token': csrfToken(CUST_1_WEB_TOKEN),
  };
  const other = { Authorization: `Bearer ${CUST_2_TOKEN}` };
  const upload = (headers, bytes = captured, hands) => {
    const form = new FormData();
    form.append('consent', 'true');
    if (hands) form.append('handLandmarks', JSON.stringify(hands));
    form.append(
      'file',
      new Blob([bytes], { type: 'image/png' }),
      'capture.png',
    );
    return fetch(`${base}/persons`, { method: 'POST', headers, body: form });
  };

  assert.equal((await upload({ ...cookie, ...origin })).status, 403);
  assert.equal(
    (await upload({ ...web, Origin: 'https://untrusted.example.test' })).status,
    403,
  );
  assert.equal(
    (await upload(web, Buffer.from('invalid image bytes'))).status,
    415,
  );
  assert.equal(
    (await upload(web, Buffer.alloc(5 * 1024 * 1024 + 1))).status,
    413,
  );
  assert.equal(calls.length, 0);

  const uploaded = await upload(web, captured, [Array.from({ length: 21 }, () => [2500, 5000])]);
  assert.equal(uploaded.status, 201);
  const { key } = await uploaded.json();
  const create = await fetch(`${base}/jobs`, {
    method: 'POST',
    headers: { ...web, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personImageKey: key,
      productId: '109',
      variantId: '1023',
      garmentType: 'upper_body',
      aspectRatio: '3:4',
    }),
  });
  assert.equal(create.status, 202);
  let job = await create.json();
  assert.equal(job.status, 'processing');
  assert.equal(job.resultUrls, undefined);

  const jobPath = `${base}/jobs/${job.id}`;
  assert.equal((await fetch(jobPath, { headers: other })).status, 404);
  const progress = await fetch(jobPath, { headers: { ...cookie, ...origin } });
  assert.equal(progress.status, 200);
  assert.equal((await progress.json()).status, 'processing');
  assert.equal(calls.length, 1);
  const [{ input, signal }] = calls;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(input.personImage.bytes, captured);
  assert.equal(input.personImage.handLandmarks, undefined);
  assert.deepEqual(input.garment.image, {
    bytes: garment,
    contentType: 'image/png',
  });
  assert.deepEqual(input.config, {
    garmentType: 'upper_body',
    aspectRatio: '3:4',
    prompt: undefined,
  });

  release([{ bytes: outcome, contentType: 'image/png' }]);
  for (
    let attempts = 0;
    attempts < 30 && job.status === 'processing';
    attempts += 1
  ) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const response = await fetch(jobPath, {
      headers: { ...cookie, ...origin },
    });
    job = await response.json();
  }
  assert.equal(job.status, 'completed');
  const [url] = job.resultUrls;
  const imageUrl = new URL(url, base);
  assert.equal((await fetch(imageUrl, { headers: other })).status, 404);
  const result = await fetch(imageUrl, { headers: { ...cookie, ...origin } });
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), outcome);
});

test('Studio TryOn supports 2 variants, background, 9:16 ratio, ownership, and Admin Ghost Mannequin extract', async () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'tryon-on-'));
  const mockAi = await startMockAiServer();
  const prevEnv = {
    TRYON_ENABLED: process.env.TRYON_ENABLED,
    AI_SERVICE_URL: process.env.AI_SERVICE_URL,
    COLAB_VTON_URL: process.env.COLAB_VTON_URL,
    AUTH_WEB_ORIGIN: process.env.AUTH_WEB_ORIGIN,
  };
  process.env.TRYON_ENABLED = 'true';
  process.env.AI_SERVICE_URL = mockAi.url;
  process.env.COLAB_VTON_URL = mockAi.url;
  process.env.AUTH_WEB_ORIGIN = 'http://localhost:8081';

  const app = await NestFactory.create(buildTestModule(tempDir), {
    logger: false,
  });
  configureHttp(app);
  await app.listen(0, '127.0.0.1');
  const baseUrl = await app.getUrl();

  const c1Header = { Authorization: `Bearer ${CUST_1_TOKEN}` };
  const c2Header = { Authorization: `Bearer ${CUST_2_TOKEN}` };

  try {
    // Config detects active Colab provider & supported ratios
    const cfg = await (await fetch(`${baseUrl}/api/v1/tryon/config`)).json();
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.provider, 'colab-gpu');
    assert.deepEqual(cfg.supportedRatios, ['3:4', '9:16']);

    // Unauthenticated & missing consent denied
    assert.equal(
      (await fetch(`${baseUrl}/api/v1/tryon/persons`, { method: 'POST' }))
        .status,
      401,
    );

    const noConsentForm = new FormData();
    noConsentForm.append('consent', 'false');
    noConsentForm.append(
      'file',
      new Blob([makeSamplePng()], { type: 'image/png' }),
      'cam.png',
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/v1/tryon/persons`, {
          method: 'POST',
          headers: c1Header,
          body: noConsentForm,
        })
      ).status,
      400,
    );

    // Upload person photo & optional background photo as Customer 1
    const personForm = new FormData();
    personForm.append('consent', 'true');
    personForm.append(
      'file',
      new Blob([makeSamplePng()], { type: 'image/png' }),
      'cam.png',
    );
    const upPerson = await fetch(`${baseUrl}/api/v1/tryon/persons`, {
      method: 'POST',
      headers: c1Header,
      body: personForm,
    });
    assert.equal(upPerson.status, 201);
    const { key: personImageKey } = await upPerson.json();

    const bgForm = new FormData();
    bgForm.append(
      'file',
      new Blob([makeSamplePng(220, 220, 220)], { type: 'image/png' }),
      'studio.png',
    );
    const upBg = await fetch(`${baseUrl}/api/v1/tryon/backgrounds`, {
      method: 'POST',
      headers: c1Header,
      body: bgForm,
    });
    assert.equal(upBg.status, 201);
    const { key: backgroundImageKey } = await upBg.json();

    // Cross-user IDOR denied with 404
    const idorJob = await fetch(`${baseUrl}/api/v1/tryon/jobs`, {
      method: 'POST',
      headers: { ...c2Header, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personImageKey,
        productId: '109',
        variantId: '1023',
        garmentType: 'full_body',
      }),
    });
    assert.equal(idorJob.status, 404);

    // Create 9:16 job with background & custom prompt -> HTTP 202 & 2 result variants
    const created = await fetch(`${baseUrl}/api/v1/tryon/jobs`, {
      method: 'POST',
      headers: { ...c1Header, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personImageKey,
        backgroundImageKey,
        productId: '109',
        variantId: '1023',
        garmentType: 'full_body',
        aspectRatio: '9:16',
        prompt: 'soft studio lighting',
      }),
    });
    assert.equal(created.status, 202);
    let job = await created.json();

    for (let i = 0; i < 20 && job.status !== 'completed'; i += 1) {
      await new Promise((r) => setTimeout(r, 30));
      job = await (
        await fetch(`${baseUrl}/api/v1/tryon/jobs/${job.id}`, {
          headers: c1Header,
        })
      ).json();
    }
    assert.equal(job.status, 'completed');
    assert.equal(job.resultUrls.length, 2);
    assert.deepEqual(mockAi.getLastInferFields(), {
      hasBg: true,
      is916: true,
      hasPrompt: true,
    });

    // Owner fetches both PNG variants; Customer 2 gets 404
    for (const urlPath of job.resultUrls) {
      const okImg = await fetch(`${baseUrl}${urlPath}`, { headers: c1Header });
      assert.equal(okImg.status, 200);
      assert.equal(okImg.headers.get('content-type'), 'image/png');
      assert.equal(
        (await fetch(`${baseUrl}${urlPath}`, { headers: c2Header })).status,
        404,
      );
    }

    // Customer cannot call Admin Ghost Mannequin extraction (403); Admin succeeds (200)
    const extractForm = new FormData();
    extractForm.append('targetMode', 'full');
    extractForm.append('prompt', 'tách áo dài sạch nền trắng');
    extractForm.append(
      'file',
      new Blob([makeSamplePng()], { type: 'image/png' }),
      'garment.png',
    );
    const custExtract = await fetch(
      `${baseUrl}/api/v1/tryon/admin/extract-garment`,
      { method: 'POST', headers: c1Header, body: extractForm },
    );
    assert.equal(custExtract.status, 403);

    const { csrfToken } = require('../dist/auth/session-http');
    const adminToken = ADMIN_WEB_TOKEN;
    const adminExtractForm = new FormData();
    adminExtractForm.append('targetMode', 'full');
    adminExtractForm.append(
      'file',
      new Blob([makeSamplePng()], { type: 'image/png' }),
      'garment.png',
    );
    const adminExtract = await fetch(
      `${baseUrl}/api/v1/tryon/admin/extract-garment`,
      {
        method: 'POST',
        headers: {
          Origin: 'http://localhost:8081',
          Cookie: `__Host-session=${adminToken}`,
          'X-CSRF-Token': csrfToken(adminToken),
        },
        body: adminExtractForm,
      },
    );
    assert.equal(adminExtract.status, 201);
    const extracted = await adminExtract.json();
    assert.ok(extracted.dataUri.startsWith('data:image/png;base64,'));

    // AI worker error transitions job cleanly to 'failed'
    mockAi.setFailNext(true);
    const failRes = await fetch(`${baseUrl}/api/v1/tryon/jobs`, {
      method: 'POST',
      headers: { ...c1Header, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        personImageKey,
        productId: '109',
        variantId: '1023',
        garmentType: 'full_body',
      }),
    });
    let failedJob = await failRes.json();
    for (let i = 0; i < 20 && failedJob.status !== 'failed'; i += 1) {
      await new Promise((r) => setTimeout(r, 30));
      failedJob = await (
        await fetch(`${baseUrl}/api/v1/tryon/jobs/${failedJob.id}`, {
          headers: c1Header,
        })
      ).json();
    }
    assert.equal(failedJob.status, 'failed');
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await app.close();
    await mockAi.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
});
