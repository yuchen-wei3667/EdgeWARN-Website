import type { ReleaseRoute } from '@/utils/releases/releaseNotes';

/**
 * The versions each page's "What's new" modal has shown and the person dismissed, as
 * `{ "map": ["1.0.0", "1.0.1"], "models": [...], "dashboard": [...] }`. A page missing from the object has never been
 * visited. Kept per page, so dismissing a release on the map still shows its models changes on /models.
 */
const KEY = 'ew-versions-looked';

type Store = Partial<Record<ReleaseRoute, string[]>>;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

function readStore(): Store {
  const raw = window.localStorage.getItem(KEY);
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Store : {};
  } catch {
    return {};
  }
}

/**
 * The page's `versionsLooked`, `null` when the page has never been visited, or `undefined` when storage is
 * unavailable (the modal then stays shut rather than opening on every load).
 */
export function readVersionsLooked(route: ReleaseRoute): string[] | null | undefined {
  try {
    const looked = readStore()[route];
    return isStringArray(looked) ? looked : null;
  } catch {
    return undefined;
  }
}

export function writeVersionsLooked(route: ReleaseRoute, looked: string[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...readStore(), [route]: looked }));
  } catch { /* storage unavailable */ }
}
