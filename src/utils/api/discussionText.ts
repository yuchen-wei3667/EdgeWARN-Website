/**
 * The text of an SPC mesoscale discussion or a WPC mesoscale precipitation discussion, read into fields.
 * Pure: the map's MD popup (`fetchSpcMcdDiscussion`) and the `/automation/mds` card both read the product
 * through it, so there is one set of patterns. A field the text does not have is null; nothing is guessed.
 */

export type DiscussionOffice = 'spc' | 'wpc';

export interface DiscussionText {
  office: DiscussionOffice;
  /** "Mesoscale Discussion 1847", "Mesoscale Precipitation Discussion 0412". */
  number: number | null;
  areas: string | null;
  /** As written: "Severe potential...Tornado Watch likely". */
  concerning: string | null;
  /** "191841Z - 192145Z", as written. */
  validText: string | null;
  /** The valid period as ISO times (UTC), resolved against the month the product was issued in. */
  validStart: string | null;
  validEnd: string | null;
  /** The time line, "1241 PM CST Thu Nov 19 2026", and the same as an ISO time (UTC). */
  issuedText: string | null;
  issued: string | null;
  /** Minutes east of UTC of the issuing office's clock (-360 for CST). */
  issuedOffsetMinutes: number | null;
  summary: string | null;
  /** SPC: "Probability of Watch Issuance...80 percent". */
  watchProbability: number | null;
  /** SPC: the `MOST PROBABLE PEAK ...` lines, as written ("95-135 MPH"). */
  peaks: { tornado: string | null; wind: string | null; hail: string | null };
  /** WPC: the heaviest rain rate and storm totals named in the text, in inches ("2-3", "up to 3", "3+"). */
  rainRate: string | null;
  rainTotals: string | null;
  polygon: GeoJSON.Polygon | null;
}

const NAMED_ENTITIES: Record<string, string> = {
    amp: '&',
    apos: "'",
    gt: '>',
    lt: '<',
    nbsp: ' ',
    quot: '"',
};

function decodeHtmlEntities(value: string): string {
    return value.replace(
        /&(#x[\da-f]+|#\d+|[a-z]+);/gi,
        (entity, code: string) => {
            if (code.startsWith('#x') || code.startsWith('#X')) {
                return String.fromCodePoint(Number.parseInt(code.slice(2), 16));
            }
            if (code.startsWith('#')) {
                return String.fromCodePoint(Number.parseInt(code.slice(1), 10));
            }
            return NAMED_ENTITIES[code.toLowerCase()] ?? entity;
        },
    );
}

/** The product text in a discussion page's `<pre>`, tags dropped and entities decoded; empty when there is none. */
export function extractDiscussionText(html: string): string {
    const preMatch = html.match(/<pre\b[^>]*>([\s\S]*?)<\/pre>/i);
    if (!preMatch?.[1]) return '';

    return decodeHtmlEntities(
        preMatch[1]
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, ''),
    )
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .trim();
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const ZONES: Record<string, number> = {
  UTC: 0, GMT: 0, EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420,
  AKST: -540, AKDT: -480, HST: -600,
};

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/** A `Concerning...` value for display: "Tornado Watch 707..." → "Tornado Watch 707", inner `...` as a comma. */
export function concernLabel(concerning: string | null): string | null {
  return squash(concerning ?? '').replace(/\.{3,}$/, '').replace(/\.{3,}/g, ', ') || null;
}

/** The text after `label...` up to the next blank line, on one line. */
function paragraphAfter(text: string, label: RegExp): string | null {
  const match = text.match(new RegExp(`(?:^|\\n)[ \\t]*${label.source}\\.{3}([\\s\\S]*?)(?:\\n[ \\t]*\\n|$)`, 'i'));
  const value = match ? squash(match[1]) : '';
  return value || null;
}

/** "1241 PM CST Thu Nov 19 2026" read as UTC, with the office's offset. */
function parseIssued(line: string): { iso: string; offset: number } | null {
  const match = line.match(/^(\d{3,4})\s+(AM|PM)\s+([A-Z]{3,4})\s+[A-Z]{3}\s+([A-Z]{3})\s+(\d{1,2})\s+(\d{4})$/i);
  if (!match) return null;
  const [, hm, half, zone, month, day, year] = match;
  const offset = ZONES[zone.toUpperCase()];
  const monthIndex = MONTHS.indexOf(month.toUpperCase());
  if (offset === undefined || monthIndex < 0) return null;
  const hour12 = Number(hm.slice(0, -2));
  const minute = Number(hm.slice(-2));
  const hour = (hour12 % 12) + (half.toUpperCase() === 'PM' ? 12 : 0);
  const ms = Date.UTC(Number(year), monthIndex, Number(day), hour, minute) - offset * 60_000;
  return { iso: new Date(ms).toISOString(), offset };
}

/** A `DDHHMM` day-time in the month nearest `nearMs` (a period may run past midnight at month end). */
function resolveDayTime(ddhhmm: string, nearMs: number): number {
  const day = Number(ddhhmm.slice(0, 2));
  const hour = Number(ddhhmm.slice(2, 4));
  const minute = Number(ddhhmm.slice(4, 6));
  const near = new Date(nearMs);
  const candidates = [-1, 0, 1].map(shift => Date.UTC(near.getUTCFullYear(), near.getUTCMonth() + shift, day, hour, minute));
  return candidates.reduce((best, candidate) => (Math.abs(candidate - nearMs) < Math.abs(best - nearMs) ? candidate : best));
}

/**
 * `LAT...LON` groups `LLLLOOOO`: lat = LLLL / 100, lon = -(OOOO / 100), less another 100 when OOOO is
 * under 5000 (the hundreds digit is dropped from 100°W on). The ring is closed.
 */
export function decodeLatLon(text: string): GeoJSON.Polygon | null {
  const block = text.match(/LAT\.{3}LON((?:\s+\d{8})+)/i);
  if (!block) return null;
  const ring: GeoJSON.Position[] = (block[1].match(/\d{8}/g) ?? []).map(group => {
    const lat = Number(group.slice(0, 4)) / 100;
    const raw = Number(group.slice(4));
    const lon = -(raw / 100 + (raw < 5000 ? 100 : 0));
    return [Math.round(lon * 100) / 100, lat];
  });
  if (ring.length < 3) return null;
  const [first, last] = [ring[0], ring[ring.length - 1]];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
  return { type: 'Polygon', coordinates: [ring] };
}

const AMOUNT = String.raw`(?:up to\s+)?\d+(?:\.\d+)?(?:\s*(?:-|to)\s*\d+(?:\.\d+)?)?\+?`;
const INCHES = String.raw`(?:"|''|\s*in(?:ch(?:es)?)?\.?(?![a-z]))`;

/** "2 to 3+" → "2-3+", "Up to 3" → "up to 3", "up to 1 to 2" → "1-2". */
function tidyAmount(amount: string): string {
  const text = squash(amount).toLowerCase();
  const upTo = text.startsWith('up to');
  const range = (upTo ? text.slice(5) : text).trim().replace(/\s*(?:-|to)\s*/g, '-');
  return upTo && !range.includes('-') ? `up to ${range}` : range;
}

const upper = (amount: string) => Math.max(...(amount.match(/\d+(?:\.\d+)?/g) ?? ['0']).map(Number));

/** The largest of the amounts the patterns find, so "rates of 1-2 in/hr, locally 3 in/hr" reads 3. */
function heaviest(text: string, patterns: RegExp[]): string | null {
  const found = patterns.flatMap(pattern => [...text.matchAll(pattern)].map(match => tidyAmount(match[1])));
  return found.length ? found.reduce((best, amount) => (upper(amount) > upper(best) ? amount : best)) : null;
}

const RATE_PATTERNS = [
  new RegExp(String.raw`(${AMOUNT})${INCHES}\s*(?:\/|per\s+)\s*(?:hr|hour)\b`, 'gi'),
];
const TOTAL_PATTERNS = [
  new RegExp(String.raw`totals?\s+(?:of\s+)?(?:around\s+|near\s+)?(${AMOUNT})${INCHES}`, 'gi'),
  new RegExp(String.raw`(${AMOUNT})${INCHES}\s+(?:of\s+)?(?:additional\s+)?(?:rain(?:fall)?\s+)?totals\b`, 'gi'),
];

export function parseDiscussionText(text: string, office: DiscussionOffice): DiscussionText {
  const body = text.replace(/\r\n?/g, '\n');
  const number = body.match(/Mesoscale\s+(?:Precipitation\s+)?Discussion\s+(\d{1,4})/i);
  const issuedLine = body.split('\n').map(line => line.trim()).find(line => parseIssued(line));
  const issued = issuedLine ? parseIssued(issuedLine) : null;
  const valid = body.match(/Valid\s+(\d{6})Z\s*-\s*(\d{6})Z/i);
  let validStart: string | null = null;
  let validEnd: string | null = null;
  if (valid) {
    const near = issued ? Date.parse(issued.iso) : Date.now();
    const start = resolveDayTime(valid[1], near);
    let end = resolveDayTime(valid[2], start);
    if (end < start) end = start;
    validStart = new Date(start).toISOString();
    validEnd = new Date(end).toISOString();
  }
  const watch = body.match(/Probability of Watch Issuance\s*\.*\s*(\d+)\s*percent/i);
  const peak = (name: string) => body.match(new RegExp(`MOST PROBABLE PEAK ${name}\\s*\\.*(.+)`, 'i'))?.[1].trim() || null;
  const discussion = paragraphAfter(body, /DISCUSSION/);
  const rainText = office === 'wpc' ? squash(body.split(/\n[ \t]*ATTN\.{3}/i)[0]) : '';

  return {
    office,
    number: number ? Number(number[1]) : null,
    areas: paragraphAfter(body, /Areas affected/),
    concerning: paragraphAfter(body, /Concerning/),
    validText: valid ? `${valid[1]}Z - ${valid[2]}Z` : null,
    validStart,
    validEnd,
    issuedText: issuedLine ?? null,
    issued: issued?.iso ?? null,
    issuedOffsetMinutes: issued?.offset ?? null,
    summary: paragraphAfter(body, /SUMMARY/) ?? (office === 'wpc' ? discussion : null),
    watchProbability: watch ? Number(watch[1]) : null,
    peaks: { tornado: peak('TORNADO INTENSITY'), wind: peak('WIND GUST'), hail: peak('HAIL SIZE') },
    rainRate: office === 'wpc' ? heaviest(rainText, RATE_PATTERNS) : null,
    rainTotals: office === 'wpc' ? heaviest(rainText, TOTAL_PATTERNS) : null,
    polygon: decodeLatLon(body),
  };
}
