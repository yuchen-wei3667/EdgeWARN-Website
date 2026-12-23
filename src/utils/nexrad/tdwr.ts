/**
 * The FAA's Terminal Doppler Weather Radars: 45 C-band radars beside large airports. They sweep the lowest tilt as often
 * as once a minute and resolve 150 m along the beam, but see only 89 km in detail and carry reflectivity and velocity
 * alone. The NWS publishes them as Level III products; there is no Level II.
 */
import { NEXRAD_SITE_BY_ID, TDWR_SITES } from '@edgewarn/web-utils/nexrad';
import type { NexradSite } from '../../types/nexrad.ts';

/** The city or airport each radar serves: the package names them by three letters, which say little on a card. */
const PLACE: Readonly<Record<string, string>> = {
    TADW: 'Andrews AFB', TATL: 'Atlanta', TBNA: 'Nashville', TBOS: 'Boston', TBWI: 'Baltimore', TCLT: 'Charlotte',
    TCMH: 'Columbus', TCVG: 'Cincinnati', TDAL: 'Dallas Love Field', TDAY: 'Dayton', TDCA: 'Washington National', TDEN: 'Denver',
    TDFW: 'Dallas/Fort Worth', TDTW: 'Detroit', TEWR: 'Newark', TFLL: 'Fort Lauderdale', THOU: 'Houston Hobby', TIAD: 'Washington Dulles',
    TIAH: 'Houston Bush', TICH: 'Wichita', TIDS: 'Indianapolis', TJFK: 'New York JFK', TLAS: 'Las Vegas', TLVE: 'Cleveland',
    TMCI: 'Kansas City', TMCO: 'Orlando', TMDW: 'Chicago Midway', TMEM: 'Memphis', TMIA: 'Miami', TMKE: 'Milwaukee',
    TMSP: 'Minneapolis', TMSY: 'New Orleans', TOKC: 'Oklahoma City', TORD: 'Chicago O’Hare', TPBI: 'West Palm Beach', TPHL: 'Philadelphia',
    TPHX: 'Phoenix', TPIT: 'Pittsburgh', TRDU: 'Raleigh-Durham', TSDF: 'Louisville', TSJU: 'San Juan', TSLC: 'Salt Lake City',
    TSTL: 'St. Louis', TTPA: 'Tampa', TTUL: 'Tulsa',
};

export const TDWR_STATIONS: readonly NexradSite[] = TDWR_SITES.map((site) => ({ ...site, name: PLACE[site.id] ?? site.name }));
const TDWR_BY_ID = new Map(TDWR_STATIONS.map((site) => [site.id, site]));

export const isTdwrSite = (siteId: string | null): boolean => siteId !== null && TDWR_BY_ID.has(siteId);

/** A station of either network. */
export const radarStationOf = (siteId: string): NexradSite | null => NEXRAD_SITE_BY_ID.get(siteId) ?? TDWR_BY_ID.get(siteId) ?? null;

/** Reflectivity of the sweep that opens each volume: coarser, and seen much farther out. A moment of its own, at the lowest tilt's angle. */
export const TDWR_LONG_RANGE_MOMENT = 'LREF';
