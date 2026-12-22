---
version: 1.0.1
date: 2026-12-19
headline: The map works without EdgeWARN Core, and Models loads faster
---

<!--
This file holds the current version's notes only. Older versions live in content/releases/<version>.md.
Start the next version with `npm run release:next <version>`; see CONTRIBUTING.md, "Release notes".
Each line: - [pages] What changed, in plain words. Pages: map, models, dashboard.
-->

## New
- [map] The map now works even when EdgeWARN Core is offline. It shows the latest radar instead.

## Improved
- [models] Models opens and reloads much faster.
- [models] Frames you have already seen show up right away.

## Fixed
- [map] The map no longer stays blank when EdgeWARN Core has no data yet.
