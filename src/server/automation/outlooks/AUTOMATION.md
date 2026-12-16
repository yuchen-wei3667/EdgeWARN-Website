# `/automation/outlooks` and `/automation/mds`

Two server-drawn Instagram cards, built like `/automation/alerts`: a dark poster with the words first, a rounded window onto the map, then the scale.

```
GET /automation/outlooks?type=spc|wpc&day=1..5           post: SPC convective outlook or WPC excessive rainfall outlook
GET /automation/outlooks/story?type=spc|wpc&day=1..5     the same as a story
GET /automation/mds?type=spc|wpc&id=<int>                post: SPC mesoscale discussion or WPC mesoscale precipitation discussion
GET /automation/mds/story?type=spc|wpc&id=<int>          the same as a story
```

The post is 1080 × 1350. The story is 1080 × 1920 and keeps its content out of the 250 px Instagram covers at the top and the bottom. Nothing on either card is smaller than 30 card pixels. Both routes need an `auth_token` from `POST /automation/auth`, as `/automation/alerts` does (the dev server skips it unless `ENABLE_AUTH_ON_DEV_SERVER` is set).

## Keys

Unknown keys are ignored. Every problem with the query is reported at once, before the token is checked.

`/automation/outlooks`

| Key | Value | Default |
| --- | --- | --- |
| `type` | `spc` or `wpc`, any case. | Required. |
| `day` | `1` to `5`. Days 6-8 are not offered. | Required. |
| `download` | `1` saves the JPEG (`Content-Disposition: attachment`). | Shown inline. |

`/automation/mds`

| Key | Value | Default |
| --- | --- | --- |
| `type` | `spc` or `wpc`. | Required. |
| `id` | The discussion number, `1` to `9999`. | Required. |
| `year` | 4-digit year. A number repeats every year, so an MD from late December asked for in January needs it. | The current UTC year. |
| `download` | `1` saves the JPEG. | Shown inline. |

## What the outlook card draws

| type | day | Source | Scale |
| --- | --- | --- | --- |
| spc | 1, 2 | `day{n}otlk_cat` + `torn`, `wind`, `hail` | 1 Marginal … 5 High; hazard chips (hatched swatch for a conditional intensity group) |
| spc | 3 | `day3otlk_cat` | 1 Marginal … 5 High |
| spc | 4, 5 | `day{n}prob` (day 4-8) | 15% / 30% |
| wpc | 1-5 | ERO MapServer layer `day - 1` | 1 Marginal … 4 High |

**Two modes.** When the home point (`AUTOMATION_HOME_*`, see `HOME_POINT` in `config/automation.ts`) is inside any area on the scale (general thunderstorms count), the window zooms to it ± 5° lon, ± 2.25° lat (`OUTLOOK_LOCAL_SPAN`, always shown whole), and the title, accent, ladder and chips switch to the home point's level; the lead and the footer name the national top. Otherwise the window is the lower 48 and the card names the national top. The rule is `isEdgemontRisk` in `components/Automation/outlooks/model.ts`.

**Words.** SPC days 1-3 lead with the outlook's `...SUMMARY...`; days 4-5 with the first sentence of the day 4-8 discussion; WPC with "Flash flooding likely in {states}". States come from the bundled Census 1:20m boundaries (`data/us-states-20m.json`), west to east, up to three, else the region ("the Mid-South"). Colours are the map's (`SPC_OUTLOOK_COLORS`, `SPC_D48_COLORS`, `SPC_PROB_COLORS`, `WPC_ERO_COLORS`). An empty outlook is a 200 with the quiet card: "no risk" is worth posting.

## What the MD card draws

The product text is read from SPC's page (`/products/md/md{NNNN}.html`, or `/products/md/{yyyy}/…` for another year) or WPC's (`metwatch_mpd_multi.php?md={N}&yr={yyyy}`) and parsed by `parseDiscussionText` (`utils/api/discussionText.ts`, shared with the map's MD popup). The title is the concern in plain words (`mdCopy.ts`), the accent the official colour of the watch it is about (tornado, severe thunderstorm, flash flood, winter storm), else the MD red. The window frames the MD's `LAT...LON` outline. The post has the watch ring (SPC, when a probability is given) beside the metric list; the story has the ring beside the two-line summary, then the metric tiles. A WPC rain rate or total the text names no number for is left out. An expired MD still renders, with "Expired" in the kicker.

## Responses (both routes)

| Status | Body | When |
| --- | --- | --- |
| 200 | `image/jpeg` | `edgewarn-outlook-{type}-day{n}-{yyyymmdd-hhmm}[-story].jpg` (the issue time, UTC) or `edgewarn-md-{type}-{id}-{yyyy}[-story].jpg`. |
| 400 | `{ error, issues: [...] }` | The query has problems. |
| 401 / 429 | `{ error }` | No valid `auth_token`; too many requests (`OUTLOOK_RATE_LIMIT`, `MD_RATE_LIMIT`, each counted apart). |
| 404 | `{ status: "not_found" }` | No discussion with that number in that year (MDs only). |
| 502 | `{ error, source }` | `SPC`, `WPC` or `basemap` failed, or a feed's shape has changed. |
| 504 | `{ error }` | Past the 30 s deadline. |

**Cache.** JPEGs for 10 minutes, keyed by type, day, issue time and format (outlooks) or type, year, id and format (MDs; a day once the valid period has ended). The loaded outlook or MD is cached apart from the JPEG, so a post and a story asked for together read the source once.
