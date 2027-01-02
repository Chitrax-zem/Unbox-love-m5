import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import recover, { config } from '../../netlify/functions/recover-preview-stock.mjs';

const preview = 'a9853afd-44ab-45c1-bf9c-c059e85414f3';
const invoke = (id = preview) => recover(new Request('https://example.invalid/'), { site: { id } });
const report = { scanned: 1, released: 1, alreadyHandled: 0, notDue: 0, errors: 0, deferred: 0, truncated: false };
const env = process.env;
const originalFetch = globalThis.fetch;
const secret = 'x'.repeat(40);

describe('Netlify preview stock timer', () => {
  beforeEach(() => {
    process.env = { NODE_ENV: 'test', UNBOX_PREVIEW_RECOVERY_ENABLED: 'true', CRON_SECRET: secret };
    globalThis.fetch = async () => assert.fail('unexpected network request');
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    process.env = env;
  });

  it('runs every five minutes and sends one authenticated POST to the sandbox only', async () => {
    assert.equal(config.schedule, '*/5 * * * *');
    let calls = 0;
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(url, 'https://unbox-love-preview.netlify.app/api/cron/expire-reservations');
      assert.equal(init?.method, 'POST');
      assert.equal(init?.redirect, 'error');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer ' + secret);
      assert.ok(init?.signal);
      return Response.json({ report });
    };
    await invoke();
    assert.equal(calls, 1);
  });

  it('stays off on other sites, with production markers, in local dev or without opt-in', async () => {
    await invoke('another-site');
    process.env.UNBOX_PRODUCTION_DB = 'true';
    await invoke();
    delete process.env.UNBOX_PRODUCTION_DB;
    process.env.NETLIFY_DEV = 'true';
    await invoke();
    delete process.env.NETLIFY_DEV;
    delete process.env.UNBOX_PREVIEW_RECOVERY_ENABLED;
    await invoke();
  });

  it('refuses missing credentials before making a request', async () => {
    delete process.env.CRON_SECRET;
    await assert.rejects(invoke(), /missing its credential/);
  });

  it('surfaces failed, malformed or incomplete passes', async () => {
    globalThis.fetch = async () => new Response(null, { status: 401 });
    await assert.rejects(invoke(), /HTTP 401/);
    globalThis.fetch = async () => Response.json({ report: {} });
    await assert.rejects(invoke(), /Invalid/);
    for (const change of [{ errors: 1 }, { deferred: 1 }, { truncated: true }]) {
      globalThis.fetch = async () => Response.json({ report: { ...report, ...change } });
      await assert.rejects(invoke(), /Incomplete/);
    }
  });
});
