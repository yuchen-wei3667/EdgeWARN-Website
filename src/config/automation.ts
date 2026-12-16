/**
 * The `/automation/daily` morning card for one home place: the point,
 * the school day it is laid out around, and the route's limits.
 */

const homeEnv = (name: string) => process.env[name]?.trim() || undefined;
const homeCoordinate = (name: string, fallback: number, limit: number) => {
  const value = Number(homeEnv(name));
  return homeEnv(name) !== undefined && Number.isFinite(value) && Math.abs(value) <= limit ? value : fallback;
};
const HOME_NAME = homeEnv('AUTOMATION_HOME_NAME') ?? 'Home';

/**
 * The place the automation cards are about: the daily card's default location, the outlook card's zoom target and the dot
 * on the map windows. Set `AUTOMATION_HOME_LAT`, `AUTOMATION_HOME_LON`, `AUTOMATION_HOME_NAME` (as a sentence says it),
 * `AUTOMATION_HOME_LABEL` (as a place line says it, default the name) and `AUTOMATION_HOME_TIME_ZONE` (an IANA zone).
 * The defaults are the middle of the lower 48.
 */
export const HOME_POINT = {
  lat: homeCoordinate('AUTOMATION_HOME_LAT', 39.8, 90),
  lon: homeCoordinate('AUTOMATION_HOME_LON', -98.6, 180),
  name: HOME_NAME,
  label: homeEnv('AUTOMATION_HOME_LABEL') ?? HOME_NAME,
  timeZone: homeEnv('AUTOMATION_HOME_TIME_ZONE') ?? 'America/Chicago',
};

export interface DayBand {
  label: string;
  /** Minutes after local midnight. */
  from: number;
  to: number;
  emphasis: boolean;
}

/** The walk-in band starts at 7:45 so it is wide enough to see; it still means the 8 AM walk in. */
export const SCHOOL_DAY_BANDS: readonly DayBand[] = [
  { label: 'Walk in', from: 7 * 60 + 45, to: 8 * 60 + 25, emphasis: false },
  { label: 'School', from: 8 * 60 + 25, to: 15 * 60 + 7, emphasis: true },
  { label: 'Activities', from: 16 * 60, to: 19 * 60, emphasis: false },
];
/** The sky is drawn as it looks at the walk in. */
export const WALK_IN_MINUTE = 8 * 60;
/** Hours, for the "Check before practice" tile. */
export const ACTIVITIES = { from: 16, to: 19 } as const;
export const STRIP_HOURS = { first: 6, last: 21 } as const;
/** Rain-chance percent at which a bar turns dim blue, then full blue. */
export const RAIN_BAR = { faint: 20, likely: 40 } as const;
/**
 * Wind (mph) under which the wind panel says calm, how far a gust must top the wind to be named, and the
 * gust from which wind becomes the feed cover's topic.
 */
export const WIND = { calmMph: 5, gustMarkMph: 5, topicGustMph: 30 } as const;
/**
 * The three moments the feed cover gives a value for, as local hours: the school day's, or the plain
 * parts of the day when there is no school.
 */
export const COVER_MOMENTS = {
  school: [{ label: 'Walk in', hour: 8 }, { label: 'Lunch', hour: 12 }, { label: 'After school', hour: 17 }],
  off: [{ label: 'Morning', hour: 9 }, { label: 'Afternoon', hour: 14 }, { label: 'Evening', hour: 19 }],
} as const;
/**
 * When temperature is the cover's topic (°F): a swing this wide across the strip's hours, or a walk in
 * at or under freezing (or a high from `HOT_HIGH_F`). A clear day from `warmHighF` gets the warm ground.
 */
export const COVER_TEMPERATURE = { swingF: 15, freezingF: 32, warmHighF: 65 } as const;
/** Metres per second to miles per hour, for the forecast's wind fields. */
export const MPH_PER_MS = 2.2369362921;
/** High (°F) from which the spare tile says "Water bottle". */
export const HOT_HIGH_F = 85;
/**
 * The hour-by-hour slide's five rows, as local hours: the school day's moments, or the plain parts of
 * the day when there is no school.
 */
export const HOURLY_MOMENTS = {
  school: [
    { label: 'Walk in', hour: 8 }, { label: 'Lunch', hour: 12 }, { label: 'Dismissal', hour: 15 },
    { label: 'After school', hour: 17 }, { label: 'Evening', hour: 20 },
  ],
  off: [
    { label: 'Morning', hour: 9 }, { label: 'Midday', hour: 12 }, { label: 'Afternoon', hour: 15 },
    { label: 'Late afternoon', hour: 17 }, { label: 'Evening', hour: 20 },
  ],
} as const;
/**
 * The hour-by-hour slide's heads-up line: gusts (mph) from `gustMph` after school, and a feels-like
 * temperature when the wind chill is at least `feelsGapF` under the air temperature.
 */
export const HOURLY_HEADS_UP = { gustMph: 25, feelsGapF: 5 } as const;
/** Days on the week slide, except Friday's tonight, weekend and Monday. */
export const WEEK_DAYS = 5;
/** Friday night's game window, as local hours: 7 to 10 PM. */
export const FRIDAY_NIGHT = { from: 19, to: 22 } as const;
/**
 * The week headline's rules: a daily chance (%) of rain or snow worth naming, a walk in (°F) at or
 * under freezing, a day-to-day change in the high (°F), and a game night under `gameColdF` at 7 PM.
 * Gusts use `WIND.topicGustMph`, like the cover.
 */
export const WEEK_HEADLINE = { wetChance: 40, coldWalkF: 32, swingF: 10, gameColdF: 40 } as const;

/**
 * The cover's five moments (timetable rows; the sky ribbon and the sentence's foot use the first, second
 * and fourth), with the clock each row prints. Friday's evening row is the game when it is dark by then.
 */
export const COVER_DAY_MOMENTS = {
  school: [
    { label: 'Walk in', hour: 8, time: '8:00' }, { label: 'Lunch', hour: 12, time: '12:00' },
    { label: 'Dismissal', hour: 15, time: '3:07' }, { label: 'Practice', hour: 17, time: '5:00' },
    { label: 'Evening', hour: 20, time: '8:00' },
  ],
  off: [
    { label: 'Morning', hour: 9, time: '9:00' }, { label: 'Midday', hour: 12, time: '12:00' },
    { label: 'Afternoon', hour: 15, time: '3:00' }, { label: 'Late day', hour: 17, time: '5:00' },
    { label: 'Evening', hour: 20, time: '8:00' },
  ],
  game: { label: 'Game', hour: 19, time: '7:00', sub: 'under lights' },
} as const;

/**
 * When a fact about the day is worth a cover: a likely hour
 * (`RAIN_BAR.likely`), a walk in to high swing (°F), a change from yesterday's or to tomorrow's high (°F),
 * gusts (mph), a hot high (`HOT_HIGH_F`), a grey sky (cloud share). A fact the card led with the day
 * before loses `repeatPenalty` points. Precipitation is typed by air temperature (°F) where the forecast
 * does not name it: snow at or under `snowF`, sleet to `sleetF`, rain above.
 */
export const COVER_FACTS = {
  swingF: 12, yesterdayF: 5, tomorrowF: 8, gustMph: 25, greyCloud: 0.8, warmRunF: 80,
  snowF: 32, sleetF: 35, repeatPenalty: 30,
} as const;

/**
 * The cover's post log (`server/automation/dailyHistory.ts`): entries kept per place (a season's worth,
 * so "coldest so far" can stand on it), the places kept (the ones posted for least recently go first), the posts the layout and template pickers look back over, and
 * the first month and day of the cold and warm seasons. "Of the season" needs a logged day in the
 * season's first `seasonGraceDays`; otherwise the card says "since" its first logged day.
 */
export const DAILY_HISTORY = {
  keep: 200, maxPlaces: 100, recent: 14, layoutLookback: 3, templateLookback: 7, minSeasonPosts: 5, seasonGraceDays: 7,
  coldSeason: { month: 10, day: 1 }, warmSeason: { month: 4, day: 1 },
} as const;

/** The feed post's carousel slides, in posting order. */
export type DailySlide = 'cover' | 'hourly' | 'week';

/** `cover`, `hourly` or `week`, or absent for the cover. Anything else is invalid. */
export function parseDailySlide(raw: string | null): DailySlide | null {
  if (raw == null || raw === '') return 'cover';
  return raw === 'cover' || raw === 'hourly' || raw === 'week' ? raw : null;
}

/** JPEG quality (0-100) of the card. */
export const DAILY_JPEG_QUALITY = 92;
export const DAILY_CACHE_TTL_MS = 10 * 60 * 1000;
/**
 * Requests one client may make per window; the rest get 429. One morning post is three slides and
 * the story, so this leaves room for a retry; a repeat inside the cache lifetime costs one draw.
 */
export const DAILY_RATE_LIMIT = { max: 10, windowMs: 60_000, scope: 'daily' } as const;
/** Every request gives up after this long and answers 502. */
export const DAILY_TIMEOUT_MS = 25_000;

/**
 * `/automation/alerts`: a request limit of its own (the bot posts one card per alert, plus a retry or a
 * second layer), the card cache, kept short because a warning changes by the minute, and the deadline that
 * covers the whole request: NWS, the radar and the basemap.
 */
export const ALERT_RATE_LIMIT = { max: 10, windowMs: 60_000, scope: 'alerts' } as const;
export const ALERT_CACHE_TTL_MS = 2 * 60 * 1000;
export const ALERT_TIMEOUT_MS = 30_000;

/**
 * `/automation/outlooks` and `/automation/mds`: a request limit each (a post and a story per product, plus a
 * retry), the JPEG and source caches, and the deadline that covers the whole request: the feed, the text
 * and the basemap. An MD whose valid period has ended never changes, so its card is kept a day.
 */
export const OUTLOOK_RATE_LIMIT = { max: 10, windowMs: 60_000, scope: 'outlooks' } as const;
export const OUTLOOK_CACHE_TTL_MS = 10 * 60 * 1000;
export const OUTLOOK_TIMEOUT_MS = 30_000;
export const MD_RATE_LIMIT = { max: 10, windowMs: 60_000, scope: 'mds' } as const;
export const MD_CACHE_TTL_MS = 10 * 60 * 1000;
export const MD_EXPIRED_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const MD_TIMEOUT_MS = 30_000;
/**
 * The outlook card's window when the home point is inside a risk area: this many degrees either side of it,
 * always shown whole.
 */
export const OUTLOOK_LOCAL_SPAN = { lon: 5, lat: 2.25 } as const;

/**
 * `/automation/auth`: a token lives this long from creation, and `AUTOMATION_AUTH_KEY` must be at least
 * this long to be used. `AUTH_RATE_LIMIT` counts tokens issued (by the key, one count for the server) and
 * wrong keys (by client); `TOKEN_RATE_LIMIT` counts image requests per token, every card route together.
 */
export const AUTH_TOKEN_TTL_MS = 180 * 1000;
export const AUTH_KEY_MIN_LENGTH = 32;
export const AUTH_RATE_LIMIT = { max: 10, windowMs: 60_000, scope: 'auth' } as const;
export const TOKEN_RATE_LIMIT = { max: 10, windowMs: 60_000, scope: 'token' } as const;
/**
 * Client addresses the rate limiter remembers per window. Past it, an address not yet counted gets 429,
 * so a flood of addresses cannot grow the limiter; a caller with a valid key or token is never counted here.
 */
export const RATE_LIMIT_MAX_CLIENTS = 5000;
/**
 * Entries each automation result cache (`TtlCache`) holds at most; past it the oldest is dropped. A
 * card JPEG is a few hundred KB, so this keeps one cache under roughly 100 MB whatever keys arrive.
 */
export const AUTOMATION_CACHE_MAX_ENTRIES = 256;
/**
 * Decimal places the daily card keeps of `location` (2 is about 1 km). Rounding makes `41.0`, `41.00`
 * and `41.001` one cache entry and one post-log place, so varying the digits cannot multiply the work.
 */
const DAILY_LOCATION_DECIMALS = 2;

/** `point` rounded to `decimals` places, the form the daily card caches and logs a place under. */
export function roundAutomationPoint(point: { lat: number; lon: number }, decimals: number = DAILY_LOCATION_DECIMALS): { lat: number; lon: number } {
  const scale = 10 ** decimals;
  // `+ 0` turns -0 into 0, so -0.001 and 0.001 share a key.
  const round = (value: number) => Math.round(value * scale) / scale + 0;
  return { lat: round(point.lat), lon: round(point.lon) };
}

/** `lat,lon` only; a place name, or a point off the globe, is null. Absent means the home point. */
export function parseAutomationLocation(raw: string | null): { lat: number; lon: number } | null {
  if (raw == null) return { lat: HOME_POINT.lat, lon: HOME_POINT.lon };
  const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat, lon };
}

/** `on` / `off`, or absent for auto (on Monday to Friday). Anything else is invalid. */
export function parseSchoolMode(raw: string | null): 'on' | 'off' | 'auto' | null {
  if (raw == null || raw === '' || raw === 'auto') return 'auto';
  return raw === 'on' || raw === 'off' ? raw : null;
}
