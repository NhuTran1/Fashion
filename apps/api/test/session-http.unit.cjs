const assert = require('node:assert/strict');
const test = require('node:test');

const {
  COOKIE_ATTRIBUTES,
  COOKIE_NAME,
  DEV_HTTP_COOKIE_ATTRIBUTES,
  DEV_HTTP_COOKIE_NAME,
  getWebCookie,
  getWebCookieConfig,
  requireWebOrigin,
} = require('../dist/auth/session-http');

function withEnv(vars, fn) {
  const previous = {};
  for (const [key, value] of Object.entries(vars)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('strict mode enforces __Host-session and rejects cross-port same-site reads', () => {
  withEnv(
    {
      NODE_ENV: 'test',
      AUTH_DEV_HTTP_CORS: undefined,
      AUTH_WEB_ORIGIN: 'https://shop.example.test',
    },
    () => {
      assert.deepEqual(getWebCookieConfig(), {
        name: COOKIE_NAME,
        attributes: COOKIE_ATTRIBUTES,
      });

      assert.equal(
        getWebCookie({ headers: { cookie: '__Host-session=web_token123' } }),
        'web_token123',
      );

      assert.doesNotThrow(() =>
        requireWebOrigin(
          {
            headers: {
              origin: 'https://shop.example.test',
              'sec-fetch-site': 'same-origin',
            },
          },
          'INVALID_ORIGIN',
          'read',
        ),
      );

      assert.throws(
        () =>
          requireWebOrigin(
            {
              headers: {
                origin: 'https://shop.example.test',
                'sec-fetch-site': 'same-site',
              },
            },
            'INVALID_ORIGIN',
            'read',
          ),
        (err) => err?.status === 403,
      );
    },
  );
});

test('AUTH_DEV_HTTP_CORS enables local cross-port HTTP cookie/read only outside production', () => {
  withEnv(
    {
      NODE_ENV: 'development',
      AUTH_DEV_HTTP_CORS: 'true',
      AUTH_WEB_ORIGIN: 'http://localhost:8081',
    },
    () => {
      assert.deepEqual(getWebCookieConfig(), {
        name: DEV_HTTP_COOKIE_NAME,
        attributes: DEV_HTTP_COOKIE_ATTRIBUTES,
      });

      assert.equal(
        getWebCookie({ headers: { cookie: 'fc_session=web_dev456' } }),
        'web_dev456',
      );

      assert.doesNotThrow(() =>
        requireWebOrigin(
          {
            headers: {
              origin: 'http://localhost:8081',
              'sec-fetch-site': 'same-site',
            },
          },
          'INVALID_ORIGIN',
          'read',
        ),
      );

      assert.throws(
        () =>
          requireWebOrigin(
            {
              headers: {
                origin: 'http://evil.example.test',
                'sec-fetch-site': 'same-site',
              },
            },
            'INVALID_ORIGIN',
            'read',
          ),
        (err) => err?.status === 403,
      );
    },
  );

  withEnv(
    {
      NODE_ENV: 'production',
      AUTH_DEV_HTTP_CORS: 'true',
      AUTH_WEB_ORIGIN: 'https://shop.example.test',
    },
    () => {
      assert.deepEqual(getWebCookieConfig(), {
        name: COOKIE_NAME,
        attributes: COOKIE_ATTRIBUTES,
      });
    },
  );
});
