---
version: 1.1.0
date: 2026-12-22
headline: Models in 3D, cross sections, and a faster map
---

<!--
This file holds the current version's notes only. Older versions live in content/releases/<version>.md.
Start the next version with `npm run release:next <version>`; see CONTRIBUTING.md, "Release notes".
Each line: - [pages] What changed, in plain words. Pages: map, models, dashboard.
-->

## New
- [map, models] Switch model fields to 3D to tilt the map. Wind, snow, precipitation and height fields rise as a surface, and a slider sets how tall.
- [models] Draw a line on the map to see a cross section of the air above it, with temperature, moisture, wind and vertical motion. Not on phones yet.
- [models] Zoom and move a cross section, and point at it to read the value, pressure and height.
- [models] Models has its own Settings, behind the gear. Change field opacity, loop speed, contours, wind barbs, meteograms, export defaults and units.
- [models] Choose what Models opens with: the default, your last session or a view you saved.
- [models] Show local time beside UTC.

## Improved
- [map] Radar and satellite show up sooner when you open the map.
- [map] Satellite images load faster and use less data.
- [map] On a computer, stepping back from the newest radar scan is almost instant.
- [map] The map opens without waiting when EdgeWARN Core is slow to answer.

## Fixed
- [map, models] Wind barbs no longer stay missing until you move the map.
