/**
 * Release notes: the format of CHANGELOG.md (the current version) and content/releases/<version>.md (every older
 * one), and the rules for which versions the "What's new" modal shows. Import-free so the server reader, the modal
 * and the tests share it.
 *
 * A file:
 *
 *     ---
 *     version: 1.1.0
 *     date: 2026-12-18
 *     headline: The map works without a backend
 *     ---
 *
 *     ## New
 *     - [map] The map plays the latest MRMS scans even when EdgeWARN Core is offline.
 *     - [map, models] ...
 *
 *     ## Improved
 *     ## Fixed
 */

/** The headline `npm run release:next` writes into a fresh CHANGELOG.md; the release test fails while it is still there. */
export const RELEASE_HEADLINE_STUB = 'Write a one-line headline for this release';

/** The most releases one page is sent. Someone further behind sees these and never the older ones. */
export const ROUTE_RELEASE_LIMIT = 12;

export const RELEASE_ROUTES =['map', 'models', 'dashboard'] as const;
export type ReleaseRoute = (typeof RELEASE_ROUTES)[number];

export const CHANGE_KINDS = ['new', 'improved', 'fixed'] as const;
export type ChangeKind = (typeof CHANGE_KINDS)[number];

export interface ReleaseChange {
  kind: ChangeKind;
  routes: ReleaseRoute[];
  text: string;
}

export interface ReleaseNote {
  /** `MAJOR.MINOR.PATCH`. */
  version: string;
  /** `YYYY-MM-DD`. */
  date: string;
  headline: string;
  changes: ReleaseChange[];
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A value wrapped in one pair of quotes, as YAML allows. */
const QUOTED_RE = /^(["'])((?:(?!\1).)*)\1$/;
const HEADINGS: Record<string, ChangeKind> = { new: 'new', improved: 'improved', fixed: 'fixed' };

export const isVersion = (value: string): boolean => VERSION_RE.test(value);

/** Orders `MAJOR.MINOR.PATCH` strings: negative when `a` is older than `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/**
 * Characters that make a note read differently from its source: control characters, zero-width and other invisible
 * ones, text direction controls, and more than four accents stacked on one letter. The zero-width joiners (U+200C,
 * U+200D) stay allowed, since emoji and some scripts need them.
 */
const DECEPTIVE_RE = /\p{Cc}|[\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|\p{M}{5,}/u;

/** Whether `value` is a `YYYY-MM-DD` day that exists; `Date` alone would roll 30 February over into March. */
function isCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Parses one release file. Throws with the file's name and the offending line when it breaks the format. */
export function parseReleaseNote(source: string, name = 'release notes'): ReleaseNote {
  const fail = (why: string): never => { throw new Error(`${name}: ${why}`); };
  const checkText = (what: string, text: string): void => {
    const found = DECEPTIVE_RE.exec(text);
    if (!found) return;
    const code = found[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    fail(`${what} "${text}" has an invisible, direction or stacked character (U+${code} at position ${found.index + 1})`);
  };
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') fail('must start with a --- front matter block');
  const end = lines.indexOf('---', 1);
  if (end < 0) fail('front matter is not closed with ---');

  const meta: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    if (!line.trim()) continue;
    const match = /^(\w+):\s*(.*)$/.exec(line);
    if (!match) fail(`bad front matter line "${line}"`);
    meta[match![1]] = match![2].trim();
  }
  const { version = '', date = '' } = meta;
  const headline = (meta.headline ?? '').replace(QUOTED_RE, '$2').trim();
  if (!isVersion(version)) fail(`version "${version}" is not MAJOR.MINOR.PATCH`);
  if (!isCalendarDate(date)) fail(`date "${date}" is not a YYYY-MM-DD day`);
  if (!headline) fail('headline is missing');
  checkText('headline', headline);

  const changes: ReleaseChange[] = [];
  let kind: ChangeKind | null = null;
  // A comment takes whole lines. One that opens inside a change is refused below, since it could hide the next ones.
  const body = lines.slice(end + 1).join('\n').replace(/^[ \t]*<!--(?:(?!-->|<!--)[\s\S])*-->[ \t]*$/gm, '');
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes('<!--')) fail(`"${trimmed}" opens a comment that is not closed on lines of its own`);
    const heading = /^##\s+(.+)$/.exec(trimmed);
    if (heading) {
      const name = heading[1].trim().toLowerCase();
      kind = Object.hasOwn(HEADINGS, name) ? HEADINGS[name] : fail(`unknown section "${heading[1]}" (use New, Improved or Fixed)`);
      continue;
    }
    const item = /^-\s+\[([^\]]*)\]\s+(.+)$/.exec(trimmed);
    if (!item) fail(`bad line "${trimmed}" (expected "- [map, models] What changed.")`);
    if (!kind) fail(`"${trimmed}" sits above the first ## section`);
    const routes = item![1].split(',').map((r) => r.trim()).filter(Boolean);
    if (!routes.length) fail(`"${trimmed}" names no page`);
    for (const route of routes) {
      if (!(RELEASE_ROUTES as readonly string[]).includes(route)) fail(`unknown page "${route}" (use ${RELEASE_ROUTES.join(', ')})`);
    }
    const text = item![2].trim();
    checkText('change', text);
    changes.push({ kind: kind!, routes: routes as ReleaseRoute[], text });
  }
  return { version, date, headline, changes };
}

/**
 * One group per kind, in the order the notes first name them, so a repeated section joins the first one. `start` is
 * the group's first line among all of them.
 */
export function groupByKind(changes: readonly ReleaseChange[]): Array<{ kind: ChangeKind; start: number; texts: string[] }> {
  const byKind = new Map<ChangeKind, string[]>();
  for (const { kind, text } of changes) {
    const texts = byKind.get(kind);
    if (texts) texts.push(text);
    else byKind.set(kind, [text]);
  }
  let next = 0;
  return [...byKind].map(([kind, texts]) => {
    const start = next;
    next += texts.length;
    return { kind, start, texts };
  });
}

/**
 * The newest `limit` releases that change `route`, newest first, each holding only that route's changes. This is
 * all the modal is sent, so the page stays the same size however long the history grows.
 */
export function releasesForRoute(releases: readonly ReleaseNote[], route: ReleaseRoute, limit: number): ReleaseNote[] {
  return releases
    .map((release) => ({ ...release, changes: release.changes.filter((change) => change.routes.includes(route)) }))
    .filter((release) => release.changes.length > 0)
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, limit);
}

/**
 * Which of `releases` (newest first) the modal shows, given the route's `versionsLooked` list. `null` means the
 * route has never been visited: a first visit shows only the newest release, and every older one counts as looked.
 */
export function unseenReleases(releases: readonly ReleaseNote[], looked: readonly string[] | null): ReleaseNote[] {
  if (looked === null) return releases.slice(0, 1);
  const seen = new Set(looked);
  return releases.filter((release) => !seen.has(release.version));
}

/** The route's list after the modal is dismissed: every version it showed is appended, plus the older ones a first visit skipped. */
export function lookedAfterDismiss(releases: readonly ReleaseNote[], looked: readonly string[] | null): string[] {
  const next = [...(looked ?? releases.map((release) => release.version))];
  for (const release of unseenReleases(releases, looked)) {
    if (!next.includes(release.version)) next.push(release.version);
  }
  return next;
}
