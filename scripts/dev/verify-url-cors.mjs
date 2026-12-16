// Verify that every URL in a source-registry document is cross-origin (CORS)
// readable from a browser, and with --range that it answers a range request.
//
//   node scripts/dev/verify-url-cors.mjs doc.md
//   node scripts/dev/verify-url-cors.mjs "https://a/x https://b/y"
//   node scripts/dev/verify-url-cors.mjs doc.md --range
//
// Each URL is fetched from a randomized Origin, mimicking a browser cross-origin
// fetch: a response is only browser-readable when it carries an
// Access-Control-Allow-Origin that matches that Origin (or is "*"). Method GET,
// the same Mode CORS uses. Only a head of the body is read -- never a full
// multi-gigabyte GRIB -- and a separate optional byte-range probe checks whether
// the host honours Range/206 without the index.
import { readFile } from 'node:fs/promises';

const HEAD_BYTES = 32 * 1024;      // read at most a head to prove the stream is live
const TIMEOUT_MS = 20_000;
const CONCURRENCY = 12;
const GREEN = '\u001b[32m';
const RED = '\u001b[31m';
const YELLOW = '\u001b[33m';
const DIM = '\u001b[2m';
const BOLD = '\u001b[1m';
const RESET = '\u001b[0m';

function randomToken() {
    return 'EWA' + Math.random().toString(16).slice(2, 10);
}

export function parseUrls(text) {
    const found = new Map(); // url -> first line it appeared on
    const lines = String(text).split('\n');
    lines.forEach((line, i) => {
        for (const match of line.matchAll(/https?:\/\/[^\s<>")\]}|]+/gi)) {
            let url = match[0].replace(/[.,;]+$/, '');
            if (url.startsWith('http') && !found.has(url)) found.set(url, i + 1);
        }
    });
    return [...found.entries()].map(([url, line]) => ({ url, line }));
}

function acaoReadability(acao, origin) {
    if (acao == null) return { corsReadable: false, header: null };
    const value = String(acao).trim();
    if (value === 'null') return { corsReadable: false, header: 'null' };
    if (value === '*') return { corsReadable: true, header: '*' };
    if (value === origin) return { corsReadable: true, header: origin };
    return { corsReadable: false, header: value };
}

async function limitRead(body, limit) {
    if (!body) return { read: 0, done: true };
    let read = 0;
    const reader = body.getReader();
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return { read, done: true };
            if (value) read += value.length;
            if (read >= limit) {
                await reader.cancel(); // cancel the remaining download
                return { read, done: false };
            }
        }
    } catch {
        return { read, done: false };
    } finally {
        reader.releaseLock();
    }
}

async function probe(url, origin, { withRange }) {
    const result = {
        url,
        host: '',
        status: null,
        corsReadable: false,
        acaoHeader: null,
        bytes: 0,
        withRange,
        error: null,
        note: null,
    };
    try {
        result.host = new URL(url).host;
    } catch {
        result.error = 'malformed url';
        return result;
    }

    const headers = {
        accept: '*/*',
        origin,
        'user-agent': 'EdgeWARN-CORS-audit/1.0 (+scripts/dev/verify-url-cors.mjs)',
    };
    if (withRange) headers.range = 'bytes=0-4095';

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), TIMEOUT_MS);
    let response;
    try {
        response = await fetch(url, { method: 'GET', headers, signal: controller.signal, redirect: 'follow' });
    } catch (cause) {
        clearTimeout(timer);
        result.error = cause.name === 'TimeoutError' ? `timeout after ${TIMEOUT_MS / 1000}s` : (cause.cause?.code ?? cause.message);
        return result;
    }
    clearTimeout(timer);

    const { corsReadable, header } = acaoReadability(
        response.headers.get('access-control-allow-origin'),
        origin,
    );
    result.status = response.status;
    result.corsReadable = corsReadable;
    result.acaoHeader = header;

    const head = await limitRead(response.body, HEAD_BYTES);
    result.bytes = head.read;
    if (head.done && head.read === 0) result.note = 'empty body';

    if (!corsReadable) result.error = result.error ?? 'no usable cross-origin allow';
    else if (response.status >= 400) result.note = result.note ?? `readable, but http ${response.status}`;
    return result;
}

async function main() {
    const args = process.argv.slice(2);
    const flags = args.filter((a) => a.startsWith('--'));
    const positional = args.filter((a) => !a.startsWith('--'));
    if (!positional.length) {
        console.error('usage: node scripts/dev/verify-url-cors.mjs <doc.md | urls> [--range]');
        process.exitCode = 2;
        return;
    }
    const target = positional[0];
    let text = target;
    if (!/^https?:\/\//.test(target) && !target.includes(' ')) {
        text = await readFile(target, 'utf8');
    }

    const entries = parseUrls(text);
    if (!entries.length) {
        console.error('no https URLs found in the target');
        process.exitCode = 2;
        return;
    }
    console.error(`${BOLD}auditing ${entries.length} URLs (${CONCURRENCY} workers)${RESET}\n`);
    const origins = [0, 1].map(() => `https://${randomToken()}.edgewarn-audit.example`);

    const results = new Array(entries.length);
    let next = 0;
    await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
        while (next < entries.length) {
            const i = next++;
            const { url } = entries[i];
            const origin = origins[i % origins.length];
            const first = await probe(url, origin, { withRange: false });
            const row = first;
            if (flags.includes('--range') && !first.error && first.status < 400) {
                row.range = await probe(url, origins[(i + 1) % origins.length], { withRange: true });
            }
            results[i] = row;
        }
    }));

    const counts = { ok: 0, blocked: 0, failed: 0 };
    for (const row of results) {
        if (row.range) row.note = row.note ?? `range http ${row.range.status}${row.range.corsReadable ? ' (readable)' : ' (no cors)'}`;
        const label = row.error
            ? (row.status ? `${YELLOW}BLOCKED${RESET}` : `${RED}UNREACH${RESET}`)
            : `${GREEN}readable${RESET}`;
        const acao = row.acaoHeader === null ? DIM + '-' + RESET : row.acaoHeader;
        const note = row.note ? ` ${DIM}${row.note}${RESET}` : '';
        console.error(
            `${label} ${acao.padEnd(24)} ${DIM}${String(row.status ?? '-').padEnd(4)}${RESET} ${row.url}${note}\n`,
        );
        if (!row.error) counts.ok++;
        else if (row.status) counts.blocked++;
        else counts.failed++;
    }

    console.error(`\n${BOLD}${counts.ok} CORS-readable${RESET}, ${counts.blocked} reachable but CORS-blocked, ${counts.failed} unreachable`);
    process.exitCode = counts.ok > 0 ? 0 : 3;
}

await main();
