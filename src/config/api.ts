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

export const EDGEWARN_ALERT_QUERY = { source: 'official' } as const;

export const EDGEWARN_PAGE_SIZE = 1000;
