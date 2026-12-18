/** User-Agent sent by server-side NWS clients. Browsers forbid this header, so clients omit it there. */
export const NWS_USER_AGENT = 'EdgeWARN-Website/1.0 (https://github.com/edgewarn)';

/** EdgeWARN v3 routes, mirrored from the Core backend. */
export const EDGEWARN_API_ROUTES = {
  stormSnapshots: '/api/v3/storm-snapshots',
  cells: '/api/v3/cells',
  alerts: '/api/v3/alerts',
  alertSnapshots: '/api/v3/alert-snapshots',
  stormProbFields: '/api/v3/stormprob-fields',
  health: '/health/ready',
} as const;

/**
 * Header the site's `/edgewarn-api` proxy adds when it could not get an answer from EdgeWARN Core: `not-configured`
 * when the operator never pointed it at a Core (or turned it off), `unreachable` when the Core it was given did not
 * answer. Core's own responses never carry it.
 */
export const EDGEWARN_CORE_STATE_HEADER = 'x-edgewarn-core';

export const EDGEWARN_ALERT_QUERY = { source: 'official' } as const;

export const EDGEWARN_PAGE_SIZE = 1000;
