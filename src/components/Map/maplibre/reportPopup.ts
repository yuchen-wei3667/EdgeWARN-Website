import { popCard, popHeader, popReadings, popSource, popText, type PopupReading } from '../popups/popupHtml';
import type { PopupIconName } from '../popups/popupIcons';

export interface ReportPopupContent {
    /** The report type's colour on the map. */
    color: string;
    /** What happened, in sentence case ("Flash flood", "Thunderstorm wind gust"). */
    title: string;
    /** Where and when, kept to one line ("Santa Cruz, CA at Nov 16, 00:43 UTC"). */
    subtitle: string;
    magnitude: string | null;
    /** The observer's own words; the most useful part of a report, so it reads as body text. */
    remark: string | null;
    /** Who reported it. */
    source: string;
}

type ReportKind = 'tornado' | 'hail' | 'wind' | 'flood' | 'snow' | 'rain' | 'other';

const KINDS: Readonly<Record<ReportKind, { match: RegExp; icon: PopupIconName; label: string }>> = {
    tornado: { match: /tornado|funnel|waterspout/i, icon: 'tornado', label: 'Rating' },
    hail: { match: /hail/i, icon: 'hail', label: 'Size' },
    wind: { match: /wind|gust|tree/i, icon: 'wind', label: 'Gust' },
    flood: { match: /flood/i, icon: 'waves', label: 'Magnitude' },
    snow: { match: /snow|sleet|ice|freez|blizzard/i, icon: 'snow', label: 'Amount' },
    rain: { match: /rain/i, icon: 'rain', label: 'Amount' },
    other: { match: /./, icon: 'warn', label: 'Magnitude' },
};

function reportKind(title: string): ReportKind {
    return (Object.keys(KINDS) as ReportKind[]).find((kind) => KINDS[kind].match.test(title)) ?? 'other';
}

/** A magnitude that leads with a number splits into number and unit; anything else reads as words. */
function magnitudeReading(label: string, magnitude: string): PopupReading {
    const match = magnitude.match(/^(\d+(?:\.\d+)?)\s*([A-Za-z"]*)/);
    return match ? { label, value: match[1], unit: match[2] || undefined } : { label, value: magnitude, small: true };
}

/** A storm report popup (NWS LSR, SPC storm report). */
export function buildReportPopupHtml(content: ReportPopupContent): string {
    const kind = KINDS[reportKind(content.title)];
    return popCard(
        popHeader({ icon: kind.icon, tone: content.color, title: content.title, subtitle: content.subtitle })
        + (content.magnitude ? popReadings([magnitudeReading(kind.label, content.magnitude)]) : '')
        + (content.remark ? popText(content.remark) : '')
        + popSource(content.source),
    );
}

const REPORT_WORDS: Readonly<Record<string, string>> = {
    TSTM: 'thunderstorm',
    'NON-TSTM': 'non-thunderstorm',
    WND: 'wind',
    GST: 'gust',
    DMG: 'damage',
    FLD: 'flood',
    HVY: 'heavy',
    MARINE: 'marine',
};

/** NWS type text arrives shouting and abbreviated ("TSTM WND GST"); show it in sentence case. */
export function reportTitleCase(typeText: string): string {
    const words = typeText.trim().split(/\s+/).filter(Boolean).map((word) => {
        const upper = word.toUpperCase();
        return REPORT_WORDS[upper] ?? word.toLowerCase();
    });
    const text = words.join(' ');
    return text ? text[0].toUpperCase() + text.slice(1) : '';
}
