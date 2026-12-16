# Weather models

The model registry (one file per model, the shared fields, `MODEL_CONFIGS`, `MODEL_IDS`, `VIEWER_MODEL_IDS`,
`MAP_MODEL_IDS`) and the engine that reads it come from `@edgewarn/web-utils/models`. Adding or changing a model
is a change to that package, followed by a release and a version bump here.

What stays in the site:

```
export.ts           the /models Export studio: sizes, regions, formats and limits
../models.ts        playback, level-of-detail, upload, cache and compare budgets for the map and the Models window
```
