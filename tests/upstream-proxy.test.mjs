import assert from 'node:assert/strict';
import test from 'node:test';

import { GET as edgewarnApi } from '../src/app/edgewarn-api/[[...path]]/route.ts';
import { GET as umamiScript } from '../src/app/telemetry/script.js/route.ts';
import { POST as umamiSend } from '../src/app/telemetry/api/send/route.ts';
import { GET as health } from '../src/app/api/health/route.ts';
import { forbidFetch, json, stubFetch } from './helpers/fetchStub.mjs';

// The /edgewarn-api and /telemetry proxies read their upstream from the environment on every request,
// so a prebuilt image can be pointed at another EdgeWARN Core or Umami when it starts.

const SITE = 'https://edgewarn.test';
const askCore = (path, init) =>
  edgewarnApi(new Request(`${SITE}/edgewarn-api/${path.join('/')}?since=1`, init), { params: Promise.resolve({ path }) });

function withEnv(t, values) {
  const saved = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  const apply = entries => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(values);
  t.after(() => apply(saved));
}

test('the Core proxy reads EDGEWARN_API_UPSTREAM per request and keeps path and query', async t => {
  withEnv(t, { EDGEWARN_API_UPSTREAM: 'http://core:5000/' });
  const calls = stubFetch(() => json({ ok: true }));
  const first = await askCore(['api', 'cells']);
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true });

  process.env.EDGEWARN_API_UPSTREAM = 'http://other:6000';
  await askCore(['api', 'timestamps']);
  assert.deepEqual(calls.map(call => call.url), ['http://core:5000/api/cells?since=1', 'http://other:6000/api/timestamps?since=1']);
});

test('the Core proxy falls back to 127.0.0.1:5000 and answers 502 when Core is down', async t => {
  withEnv(t, { EDGEWARN_API_UPSTREAM: undefined });
  const calls = stubFetch(() => {
    throw new TypeError('fetch failed');
  });
  const response = await askCore([]);
  assert.equal(calls[0].url, 'http://127.0.0.1:5000/?since=1');
  assert.equal(response.status, 502);
});

test('the proxy drops hop-by-hop headers and the decoded encoding, and keeps the rest', async t => {
  withEnv(t, { EDGEWARN_API_UPSTREAM: 'http://core:5000' });
  const calls = stubFetch(() => new Response('{}', { headers: { 'content-encoding': 'gzip', 'content-type': 'application/json', 'x-core': '1' } }));
  const response = await askCore(['api'], { headers: { connection: 'keep-alive', 'user-agent': 'test', 'x-forwarded-for': '203.0.113.9' } });
  const sent = new Headers(calls[0].init.headers);
  assert.equal(sent.get('connection'), null);
  assert.equal(sent.get('user-agent'), 'test');
  assert.equal(sent.get('x-forwarded-for'), '203.0.113.9');
  assert.equal(response.headers.get('content-encoding'), null);
  assert.equal(response.headers.get('x-core'), '1');
});

test('the telemetry proxies reach only the tracker script and the collect endpoint on UMAMI_UPSTREAM', async t => {
  withEnv(t, { UMAMI_UPSTREAM: 'http://umami:3000' });
  const calls = stubFetch(() => new Response('ok'));
  await umamiScript(new Request(`${SITE}/telemetry/script.js`));
  await umamiSend(new Request(`${SITE}/telemetry/api/send`, { method: 'POST', body: '{"type":"event"}' }));
  assert.deepEqual(calls.map(call => [call.url, call.init.method]), [
    ['http://umami:3000/script.js', 'GET'],
    ['http://umami:3000/api/send', 'POST'],
  ]);
  assert.equal(new TextDecoder().decode(calls[1].init.body), '{"type":"event"}');
});

test('/api/health answers 200 without calling any upstream', async () => {
  forbidFetch();
  const response = health();
  assert.equal(response.status, 200);
});
