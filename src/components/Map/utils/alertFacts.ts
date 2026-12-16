/** The few facts the alert popups lead with, read from an NWS alert. */
import { extractSevereHazards, getEventColors } from '@edgewarn/web-utils/alerts';
import type { NWSAlertFeature } from '@/types';
import type { PopupIconName } from '../popups/popupIcons';

export function alertIcon(event: string): PopupIconName {
    if (/tornado/i.test(event)) return 'tornado';
    if (/thunderstorm/i.test(event)) return 'zap';
    if (/flood/i.test(event)) return 'drop';
    if (/snow|winter|ice|blizzard|freez|frost/i.test(event)) return 'snow';
    if (/wind/i.test(event)) return 'wind';
    return 'warn';
}

export const alertColor = (feature: NWSAlertFeature): string => getEventColors(feature.properties.event, feature.properties.severity).border;

const clockText = (iso: string | undefined): string | null => {
    const date = new Date(iso ?? '');
    return Number.isFinite(date.getTime()) ? date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : null;
};

export const alertUntil = (feature: NWSAlertFeature): string | null => {
    const clock = clockText(feature.properties.expires);
    return clock ? `until ${clock}` : null;
};

export function alertSource(feature: NWSAlertFeature): string {
    const office = feature.properties.senderName?.replace(/^NWS /, '');
    const issued = clockText(feature.properties.sent || feature.properties.effective);
    return [office ? `NWS ${office}` : 'NWS', issued ? `issued ${issued}` : null].filter(Boolean).join(', ');
}

/** Time left as number and unit pairs: "38 min", "2 h 15 min", "1 d 3 h". Null once expired or unreadable. */
export function timeLeftParts(iso: string, now: number): Array<[string, string]> | null {
    const minutes = Math.ceil((Date.parse(iso) - now) / 60_000);
    if (!Number.isFinite(minutes) || minutes <= 0) return null;
    if (minutes < 60) return [[String(minutes), 'min']];
    if (minutes < 1440) return [[String(Math.floor(minutes / 60)), 'h'], [String(minutes % 60), 'min']];
    return [[String(Math.floor(minutes / 1440)), 'd'], [String(Math.floor((minutes % 1440) / 60)), 'h']];
}

const SHORT_HEADING: Readonly<Record<string, string>> = {
    north: 'N', northeast: 'NE', east: 'E', southeast: 'SE', south: 'S', southwest: 'SW', west: 'W', northwest: 'NW',
};

/** "NE 30 mph" from the warning text's "moving northeast at 30 mph"; null when it says no such thing. */
export function alertMotion(description: string | null | undefined): string | null {
    const match = description?.replace(/\s+/g, ' ').match(/moving (north|northeast|east|southeast|south|southwest|west|northwest) at (\d+) ?(mph|knots|kts?)/i);
    if (!match) return null;
    const unit = match[3].toLowerCase() === 'mph' ? 'mph' : 'kt';
    return `${SHORT_HEADING[match[1].toLowerCase()]} ${match[2]} ${unit}`;
}

/** Tornado, hail and wind as the warning tags them, for the warnings that carry tags. */
export function alertHazards(feature: NWSAlertFeature): Array<[string, string]> {
    const { wind, hail, tornadoConfirmation } = extractSevereHazards(feature);
    const tornado = tornadoConfirmation === 'confirmed' ? 'Confirmed' : tornadoConfirmation === 'radar-indicated' ? 'Radar indicated' : null;
    return ([['Tornado', tornado], ['Hail', hail], ['Wind', wind]] as const)
        .flatMap(([label, value]): Array<[string, string]> => (value ? [[label, value.toLowerCase().replace(/^./, (c) => c.toUpperCase())]] : []));
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The warning's own account of what is happening ("At 636 PM, ...", or its "WHAT" bullet), else its first paragraph. */
export function alertNarrative(feature: NWSAlertFeature): string {
    const paragraphs = (feature.properties.description ?? '').split(/\n\s*\n/).map((text) => text.trim()).filter(Boolean);
    const account = paragraphs.find((text) => /^(\* )?(At \d|WHAT\.\.\.)/.test(text)) ?? paragraphs[0];
    return account ? oneLine(account.replace(/^\* /, '').replace(/^WHAT\.\.\./, '')) : oneLine(feature.properties.headline ?? '');
}

/** What to do first, then what is happening. */
export function alertAdvice(feature: NWSAlertFeature): string {
    return [oneLine(feature.properties.instruction ?? ''), alertNarrative(feature)].filter(Boolean).join(' ');
}
