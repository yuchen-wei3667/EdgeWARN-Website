import { afterEach } from 'node:test';

const realFetch = globalThis.fetch;

/**
 * Replace `globalThis.fetch` for one test. `handler(url, init)` returns a Response (or throws);
 * every call is recorded as `{ url, init }`. The real fetch comes back after each test.
 */
export function stubFetch(handler) {
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({ url, init });
    return handler(url, init);
  };
  return calls;
}

afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A fetch that fails the test if anything reaches the network. */
export function forbidFetch() {
  return stubFetch(url => {
    throw new Error(`unexpected fetch: ${url}`);
  });
}

export const html = (body, init = {}) => new Response(body, { status: 200, headers: { 'content-type': 'text/html' }, ...init });
export const json = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
export const redirect = (location, status = 302) => new Response(null, { status, headers: { location } });
