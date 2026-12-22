# `/automation/models`

A link runs one Models export in the browser (NOAA S3 range reads, WebGL, WebCodecs) and ends on a download. No server rendering.

```
/automation/models?mode=image&model=hrrr&fh=6&region=northeast&size=portrait&download=1
```

`GET /automation/models` with no query, or `?help=1`, returns the JSON usage guide (`application/json`). It is generated from `AUTOMATION_PARAMS` in `utils/models/export/automation.ts`, the one definition of a key, so read the guide for the full key list, allowed values and examples. `/automation/models/guide?model=hrrr` lists that model's products and fields.

## Reading the result

The root element carries `data-export-status` (`idle`, `running`, `done`, `error`, `cancelled`), `data-export-progress` (0 to 1), `data-export-name` and `data-export-error`. Wait for `[data-export-status="done"]` (or `error`), then read or click `a#export-download`. `download=1` clicks it once; a browser that blocks that leaves the visible button.

## Rules

- A bad value stops the export and lists every problem. Nothing falls back to a different export, and unknown keys are ignored.
- `format=mp4` on a browser that cannot encode H.264 fails with a hint to use `webm`; the studio switches container on its own, this page does not.
- Same limits as the studio: 240 frames, four sizes, published steps only. A missing frame stops the job and names the valid time.
- `src=active` (the Compare tab) is not available: a link has no Compare state.
- Field opacity, contour weight and labels, height contours, barb spacing and units come from the browser's saved Settings; a fresh profile has the defaults.
- Headless Chromium needs GPU or SwiftShader for WebGL, and a visible page renders faster than a hidden one.

## Where the code is

- `utils/models/export/automation.ts`: key table, `parseAutomationParams`, `applyLeads`, `toAutomationQuery`.
- `utils/models/export/plan.ts`: `planExport`, shared with the studio.
- `components/ModelViewer/export/useExportRun.ts`: settings to file, shared with the studio.
- `utils/models/export/automationStatus.ts`: the attribute values.
- `src/proxy.ts` and `src/app/automation/models/guide/route.ts`: the bare-URL guide.
