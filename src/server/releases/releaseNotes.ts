import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseReleaseNote, releasesForRoute, type ReleaseNote, type ReleaseRoute } from '@/utils/releases/releaseNotes';

/** The most releases one page is sent. Someone further behind sees these and never the older ones. */
const ROUTE_RELEASE_LIMIT = 12;

/** CHANGELOG.md holds the current version only; every older one is archived as content/releases/<version>.md. */
const CHANGELOG = 'CHANGELOG.md';
const ARCHIVE_DIR = path.join('content', 'releases');
const ARCHIVE_FILE_RE = /^\d+\.\d+\.\d+\.md$/;

let cache: ReleaseNote[] | null = null;

function readAll(): ReleaseNote[] {
  const root = process.cwd();
  const archive = path.join(root, ARCHIVE_DIR);
  const archived = readdirSync(archive)
    .filter((name) => ARCHIVE_FILE_RE.test(name))
    .map((name) => parseReleaseNote(readFileSync(path.join(archive, name), 'utf8'), `${ARCHIVE_DIR}/${name}`));
  return [parseReleaseNote(readFileSync(path.join(root, CHANGELOG), 'utf8'), CHANGELOG), ...archived];
}

/**
 * The releases the "What's new" modal on `route` may show. Read when the layout renders, which for these static
 * routes is at build time, so the Docker image needs neither file.
 */
export function routeReleaseNotes(route: ReleaseRoute): ReleaseNote[] {
  cache ??= readAll();
  return releasesForRoute(cache, route, ROUTE_RELEASE_LIMIT);
}
