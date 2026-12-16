import { createNWSClient, createWWAClient, EdgeWARNAPI } from '@edgewarn/web-utils/net';
import { EDGEWARN_ALERT_QUERY, EDGEWARN_API_ROUTES, EDGEWARN_PAGE_SIZE, NWS_USER_AGENT } from '@/config/api';
import { ExpiringMap } from '@/utils/helpers/expiringMap';

// NWS asks every client for a User-Agent but browsers forbid setting it, so it
// is sent from the server only. `userAgent: null` omits the header entirely.
const isBrowser = typeof window !== 'undefined';

/** Shared NWS client. Server sends the User-Agent; browsers omit it. */
export const nwsClient = createNWSClient({ userAgent: isBrowser ? null : NWS_USER_AGENT });

/** Shared WWA client. Same User-Agent policy as NWS. */
export const wwaClient = createWWAClient({ userAgent: isBrowser ? null : NWS_USER_AGENT });

/** Build an EdgeWARN client for a backend base URL. */
export function createEdgeWARNClient(baseUrl: string): EdgeWARNAPI {
  return new EdgeWARNAPI(
    {
      baseUrl,
      routes: { ...EDGEWARN_API_ROUTES },
      alertQuery: { ...EDGEWARN_ALERT_QUERY },
      pageSize: EDGEWARN_PAGE_SIZE,
    },
    { cache: () => new ExpiringMap() },
  );
}
