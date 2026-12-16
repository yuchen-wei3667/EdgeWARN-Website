import { getEventColors } from '@edgewarn/web-utils/alerts';
import type { DiscussionText } from '@/utils/api/discussionText';
import { MD_CARD_LAYOUT } from '../outlooks/cardLayout';
import { easternTime } from '../outlooks/model';
import { concernCopy } from './mdCopy';

/**
 * What the `/automation/mds` card says about one SPC mesoscale discussion or WPC mesoscale precipitation
 * discussion. Pure: it reads the fields `parseDiscussionText` found and leaves out anything the product does
 * not say (a WPC metric the text names no number for has no line).
 */

export interface MdMetric { label: string; value: string }

export interface MdCardModel {
  /** "SPC Mesoscale Discussion". */
  product: string;
  /** "MD 1847 · 4:15 to 6:15 PM ET", with "Expired" after an ended one; the card sets it in capitals. */
  kicker: string;
  accent: string;
  title: string;
  areas: string;
  summary: string | null;
  /** SPC's probability of watch issuance, percent. */
  watch: number | null;
  metrics: MdMetric[];
  footLeft: string;
  footRight: string;
  polygon: GeoJSON.Polygon;
  expired: boolean;
}

const PRODUCTS = { spc: 'SPC Mesoscale Discussion', wpc: 'WPC Mesoscale Precipitation Discussion' } as const;
const HOSTS = { spc: 'spc.noaa.gov', wpc: 'wpc.ncep.noaa.gov' } as const;

/** "UP TO 90 MPH" → "Up to 90 mph", "1.5-2.5 IN" → "1.5-2.5 in". */
const peakValue = (raw: string) => raw.trim().toLowerCase().replace(/^./, letter => letter.toUpperCase());
const amount = (raw: string, unit: string) => `${raw.replace(/^./, letter => letter.toUpperCase())} ${unit}`;

/** "4:15 to 6:15 PM", "11:30 AM to 1:30 PM" (Eastern). */
function validRange(start: string | null, end: string | null): string | null {
  if (!start || !end) return null;
  const from = easternTime(start);
  const to = easternTime(end);
  const [fromHalf, toHalf] = [from.slice(-2), to.slice(-2)];
  return `${fromHalf === toHalf ? from.slice(0, -3) : from} to ${to}`;
}

/** "central San Joaquin Valley" → "Central San Joaquin Valley"; WPC's "Northern NY...Northern VT" → "Northern NY, Northern VT". */
const areasLine = (areas: string | null) => (areas ?? '').replace(/\s*\.{3,}\s*/g, ', ').replace(/^./, letter => letter.toUpperCase());

function metricsOf(text: DiscussionText): MdMetric[] {
  if (text.office === 'wpc') {
    return [
      text.rainRate && { label: 'Rain rate', value: amount(text.rainRate, 'in/hr') },
      text.rainTotals && { label: 'Totals', value: amount(text.rainTotals, 'in') },
    ].filter((metric): metric is MdMetric => !!metric);
  }
  return ([['Tornado', text.peaks.tornado], ['Wind', text.peaks.wind], ['Hail', text.peaks.hail]] as const)
    .flatMap(([label, value]) => (value ? [{ label, value: peakValue(value) }] : []));
}

export function buildMdCard(text: DiscussionText & { polygon: GeoJSON.Polygon }, now: number): MdCardModel {
  const copy = concernCopy(text.concerning);
  const expired = !!text.validEnd && Date.parse(text.validEnd) < now;
  const label = text.office === 'spc' ? 'MD' : 'MPD';
  const range = validRange(text.validStart, text.validEnd);
  const kicker = [`${label} ${String(text.number ?? '').padStart(4, '0')}`, range && `${range} ET`, expired && 'Expired'].filter(Boolean).join(' · ');
  return {
    product: PRODUCTS[text.office],
    kicker,
    accent: copy.colorEvent ? getEventColors(copy.colorEvent, 'Severe').border.toLowerCase() : MD_CARD_LAYOUT.fallbackAccent,
    title: copy.title,
    areas: areasLine(text.areas),
    summary: text.summary,
    watch: text.watchProbability,
    metrics: metricsOf(text),
    footLeft: text.issued ? `Issued ${easternTime(text.issued)} ET` : 'Issued time not given',
    footRight: HOSTS[text.office],
    polygon: text.polygon,
    expired,
  };
}
