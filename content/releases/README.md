# Release archive

One file per past release, named `<version>.md` (for example `1.0.0.md`), in the same format as `CHANGELOG.md`.
`CHANGELOG.md` at the repository root holds the current version only.

Files arrive here from `npm run release:next <version>`, which moves the current `CHANGELOG.md` in and starts a
fresh one. Do not edit an archived file: people have already seen it in the "What's new" modal.

The modal (`src/components/WhatsNew/`) reads `CHANGELOG.md` and this folder through
`src/server/releases/releaseNotes.ts`. Each page is sent only its newest releases, so this folder can grow without
making any page heavier. `tests/release-notes.test.mjs` checks every file.
