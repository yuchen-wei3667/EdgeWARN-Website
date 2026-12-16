/** What the chooser and the details popup say about one SPC or WPC outlook area. */
import { SPC_D48_COLORS, SPC_OUTLOOK_COLORS, SPC_PROB_COLORS, WPC_ERO_COLORS } from '../constants';
import { popCard, popHeader, popReadings, popRow, popScale, popSwatch, type PopupScaleStep } from '../popups/popupHtml';
import { popupIconSvg } from '../popups/popupIcons';
import type { MapClickItem } from './mapClickContent';

const SPC_CATEGORIES = [
    { code: 'TSTM', name: 'General thunderstorms' },
    { code: 'MRGL', name: 'Marginal risk' },
    { code: 'SLGT', name: 'Slight risk' },
    { code: 'ENH', name: 'Enhanced risk' },
    { code: 'MDT', name: 'Moderate risk' },
    { code: 'HIGH', name: 'High risk' },
] as const;

const PROBABILITIES: Readonly<Record<string, readonly string[]>> = {
    tornado: ['2', '5', '10', '15', '30', '45', '60'],
    hail: ['5', '15', '30', '45', '60'],
    wind: ['5', '15', '30', '45', '60'],
    any: ['15', '30'],
};

/** WPC's excessive rainfall categories: their probability within 25 miles, and a label tint readable on navy. */
const ERO = [
    { name: 'Marginal', within: '5%', ink: '#7ee07e' },
    { name: 'Slight', within: '15%', ink: '#ffff66' },
    { name: 'Moderate', within: '40%', ink: '#ff8080' },
    { name: 'High', within: '70%', ink: '#ff80ff' },
] as const;

interface OutlookSummary {
    title: string;
    /** Whose outlook and which day ("SPC day 1"). */
    source: string;
    color: string;
}

const spcKey = (item: MapClickItem) => item.id.match(/^spc:day(\d)([a-z]+):/);
const eroDay = (item: MapClickItem) => item.id.match(/^wpc-ero:(\d):/)?.[1] ?? null;

function categoryIndex(item: MapClickItem): number {
    return SPC_CATEGORIES.findIndex(({ code }) => code === item.properties?.LABEL);
}

/** The percentage of a probability area, from "5%" or the feed's "5% Tornado Risk"; null for any other area. */
const probability = (item: MapClickItem) => item.subtitle?.match(/^(\d+)%/)?.[1] ?? null;

export function outlookSummary(item: MapClickItem): OutlookSummary {
    const properties = item.properties ?? {};
    const color = String(properties._color ?? properties._stroke ?? '#94a3b8');
    const spc = spcKey(item);
    if (spc) {
        const [, day, type] = spc;
        const category = categoryIndex(item);
        const title = category >= 0
            ? SPC_CATEGORIES[category].name
            : probability(item) ? `${probability(item)}% ${Number(day) >= 4 ? 'severe' : type} risk` : String(item.subtitle ?? item.title);
        return { title, source: `SPC day ${day}`, color };
    }
    const day = eroDay(item);
    if (day) return { title: `${item.subtitle} excessive rainfall`, source: `WPC day ${day}`, color };
    return { title: item.title, source: item.subtitle || item.source || 'Weather outlook', color };
}

const utc = (value: unknown): string | null => {
    const date = typeof value === 'string' ? new Date(value) : null;
    return date && Number.isFinite(date.getTime())
        ? date.toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })
        : null;
};

function timeRows(properties: NonNullable<MapClickItem['properties']>): string {
    const from = utc(properties.VALID_ISO);
    const to = utc(properties.EXPIRE_ISO);
    const issued = utc(properties.ISSUE_ISO);
    const valid = from && to ? `${from} to ${to}` : typeof properties.valid_time === 'string' ? properties.valid_time : null;
    return (valid ? popRow('Valid', valid) : '') + (issued ? popRow('Issued', issued) : '');
}

function header(canGoBack: boolean, head: Parameters<typeof popHeader>[0]): string {
    if (!canGoBack) return popHeader(head);
    const back = `<button type="button" class="ew-pop__x" data-side="left" data-pop-action="back" aria-label="Back">${popupIconSvg('left')}</button>`;
    return popHeader({ ...head, close: true }).replace('<div class="ew-pop__head">', `<div class="ew-pop__head">${back}`);
}

function eroHtml(item: MapClickItem, day: string, canGoBack: boolean): string {
    const category = String(item.subtitle ?? '');
    const step = ERO.findIndex(({ name }) => name === category);
    const color = outlookSummary(item).color;
    const steps: PopupScaleStep[] = ERO.map(({ name, ink }) => ({ label: name, color: WPC_ERO_COLORS[name], ink }));
    return popCard(
        header(canGoBack, { icon: 'rain', tone: color, title: 'Flash flood risk', subtitle: `WPC day ${day} excessive rainfall` })
        + (step < 0 ? '' : popReadings([
            { label: 'Level', value: category, unit: `${step + 1} of ${ERO.length}` },
            { label: 'Within 25 mi', value: ERO[step].within, unit: '+' },
        ], { layout: 'lead' }) + popScale(steps, step, `${category} risk`))
        + timeRows(item.properties ?? {}),
        { size: 'mdw', edge: color },
    );
}

export function outlookDetailHtml(item: MapClickItem, canGoBack: boolean): string {
    const ero = eroDay(item);
    if (ero) return eroHtml(item, ero, canGoBack);

    const properties = item.properties ?? {};
    const summary = outlookSummary(item);
    const spc = spcKey(item);
    if (!spc) {
        return popCard(header(canGoBack, { title: summary.title, subtitle: summary.source }) + timeRows(properties), { size: 'mdw' });
    }
    const [, day, type] = spc;
    const category = categoryIndex(item);
    let scale = '';
    let level = '';
    if (category >= 0) {
        scale = popScale(SPC_CATEGORIES.map(({ code }) => ({ label: code, color: SPC_OUTLOOK_COLORS[code] })), category, summary.title);
        if (category > 0) level = popRow('Level', `${category} of ${SPC_CATEGORIES.length - 1}`);
    } else {
        const dayFourToEight = Number(day) >= 4;
        const keys = PROBABILITIES[dayFourToEight ? 'any' : type] ?? [];
        const colors = dayFourToEight ? SPC_D48_COLORS : SPC_PROB_COLORS;
        const step = keys.indexOf(probability(item) ?? '');
        if (step >= 0) {
            scale = popScale(keys.map((key) => ({ label: `${key}%`, color: colors[key] })), step, summary.title);
            level = popRow('Level', `${step + 1} of ${keys.length}`);
        } else level = popRow('Area', { html: popSwatch(summary.color) });
    }
    const kind = category >= 0 ? 'convective' : type === 'categorical' ? 'severe' : type;
    return popCard(
        header(canGoBack, { title: summary.title, subtitle: `SPC day ${day} ${kind} outlook` }) + scale + level + timeRows(properties),
        { size: 'mdw' },
    );
}
