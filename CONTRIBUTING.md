# Contributing to EdgeWARN Website

Thanks for helping. Bug reports, fixes, new data layers and documentation are all welcome. For anything larger
than a small fix, open an issue first so we can agree on the approach before you write the code.

By contributing you agree that your work is released under the project's [MIT licence](LICENSE), and that you will
follow the [Code of Conduct](CODE_OF_CONDUCT.md). Security problems go through [SECURITY.md](SECURITY.md), not a
public issue.

## Set up

You need Node.js 22.18 or later and npm. `package-lock.json` is the source of truth for dependencies.

```bash
npm ci
npm run dev        # http://localhost:3000
```

Most of the site works without a backend. Storm cells, EdgeWARN alert snapshots and the live frame list need
[EdgeWARN Core](https://github.com/ewsofficial/EdgeWARN-Core) on port 5000, or `EDGEWARN_API_UPSTREAM` pointed at
one. Configuration is described in the [README](README.md#configuration) and `.env.example`.

## Checks

Run these before you open a pull request. They should all pass with no new warnings.

| Check | Command |
| --- | --- |
| Types | `npx tsc --noEmit` |
| Lint | `npm run lint` |
| Tests | `npm test` |
| Unused files, exports and dependencies | `npm run lint:dead` (knip) |
| Copied code | `npm run lint:dupes` (jscpd) |
| Production build | `npm run build` |

The same checks run in CI on every pull request and on pushes to `dev` and `main`.

## Tests

- Tests live in `tests/` as `*.test.mjs` files and use Node's built-in `node:test` and `node:assert`.
- They import the TypeScript in `src/` directly. Node strips the types, and `tests/resolve-hooks.mjs` resolves the
  `@/` alias and extensionless imports the way the bundler does.
- Type stripping cannot run TypeScript that emits code. In `src/`, avoid `enum`, `namespace` and constructor
  parameter properties, and import types with `import type`.
- Add a test with every fix and every new module. Several tests also guard the code's shape: the raster stacks
  (MRMS, GOES, NEXRAD, models) must not import each other, and many stylesheets are checked for raw values.

## Styling

Read [`styling/STYLING.md`](styling/STYLING.md) before any CSS or visual change. In short:

- Each CSS module opens with a token block of custom properties under its own prefix, and every rule below it uses
  only those tokens.
- Sizes are `rem`; `px` only for hairlines and focus rings, and only inside the token block.
- Official NWS, SPC and WPC colours are fixed; see [`styling/official-colors.md`](styling/official-colors.md).
- Shared values are in [`styling/tokens.md`](styling/tokens.md); every stylesheet and its test is listed in
  [`styling/inventory.md`](styling/inventory.md).

## Code

- Look in `src/utils/helpers/` and `@edgewarn/web-utils` before writing a new helper; most formatting, maths, geo
  and time helpers already exist.
- Forecast models are defined in `@edgewarn/web-utils`, not here. Adding or changing one is a change to that package,
  then a version bump in this repository; see [`src/config/models/README.md`](src/config/models/README.md).
- New map overlays need a URL token; see [`src/components/Map/url/README.md`](src/components/Map/url/README.md).
- Comments explain what the code does and why, in plain words. Don't point at documents that are not in the
  repository.
- `AGENTS.md` has a longer map of the code.

## Commits and pull requests

- Write commit subjects as `type(scope): what changed`, for example `fix(map): keep the timeline on the latest
  frame`. Types in use: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`.
- Keep a pull request to one change. Say what a user would see before and after, and how you checked it.
- Target the `dev` branch. `main` follows `dev` when a set of changes is ready.
- Don't change the `version` field in `package.json` by hand; a release changes it (below).

## Release notes

The map, models and dashboard show a "What's new" modal once after a release, listing the changes since the
visitor last dismissed it on that page.

- `CHANGELOG.md` holds the **current version only**. Every older version is kept as
  `content/releases/<version>.md`, one file each, never edited once archived.
- Each change is one line under `## New`, `## Improved` or `## Fixed`, tagged with the pages it affects:
  `- [map, models] What changed, in plain words.` Pages are `map`, `models` and `dashboard`. Write for people using
  the site, not for developers.
- To start a release, run `npm run release:next 1.2.0`. It archives the current `CHANGELOG.md`, writes a fresh one
  for 1.2.0 and sets `package.json` to 1.2.0. `npm test` fails until the new headline and at least one change are
  written.
