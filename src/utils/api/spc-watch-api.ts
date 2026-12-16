import { ExpiringMap } from '../helpers/expiringMap.ts';
import type { SPCWatchDetails } from '@/types';
import { fetchWithTimeout, getSPCWatchSourceUrls } from '@edgewarn/web-utils/net';

const watchDetailsCache = new ExpiringMap<number, SPCWatchDetails | null>();
const inFlightWatchRequests = new Map<number, Promise<SPCWatchDetails | null>>();

const PROBABILITY_FIELD_MAP: Record<string, keyof SPCWatchDetails['probabilities']> = {
    'PROB OF 2 OR MORE TORNADOES': 'twoOrMoreTornadoes',
    'PROB OF 1 OR MORE STRONG /EF2-EF5/ TORNADOES': 'strongTornadoes',
    'PROB OF 10 OR MORE SEVERE WIND EVENTS': 'tenOrMoreSevereWindEvents',
    'PROB OF 1 OR MORE WIND EVENTS >= 65 KNOTS': 'windEvents65KnotsOrMore',
    'PROB OF 10 OR MORE SEVERE HAIL EVENTS': 'tenOrMoreSevereHailEvents',
    'PROB OF 1 OR MORE HAIL EVENTS >= 2 INCHES': 'hailEvents2InchesOrMore',
    'PROB OF 6 OR MORE COMBINED SEVERE HAIL/WIND EVENTS': 'sixOrMoreCombinedSevereHailWindEvents',
};

function normalizeLine(line: string): string {
    return line.replace(/\s+/g, ' ').trim();
}

function parseWatchType(line: string): SPCWatchDetails['type'] {
    const normalized = normalizeLine(line).toUpperCase();
    if (normalized.startsWith('SEVERE THUNDERSTORM WATCH PROBABILITIES')) {
        return 'Severe Thunderstorm';
    }
    if (normalized.startsWith('TORNADO WATCH PROBABILITIES')) {
        return 'Tornado';
    }
    return 'Unknown';
}

function parsePercentageValue(value: string): string | null {
    const normalized = normalizeLine(value);
    return normalized.length > 0 ? normalized : null;
}

function parseNumericValue(value: string): number | null {
    const parsed = Number.parseFloat(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
}

function parseBooleanValue(value: string): boolean | null {
    const normalized = normalizeLine(value).toUpperCase();
    if (normalized === 'YES') return true;
    if (normalized === 'NO') return false;
    return null;
}

function parseWatchText(watchNumber: number, productText: string): SPCWatchDetails {
    const lines = productText.split(/\r?\n/).map(line => line.trimEnd());
    const cleanedLines = lines.map(normalizeLine);
    const probabilityIndex = cleanedLines.findIndex(line => line === 'PROBABILITY TABLE:');
    const attributeIndex = cleanedLines.findIndex(line => line === 'ATTRIBUTE TABLE:');

    const metadataLines = cleanedLines
        .slice(0, probabilityIndex > -1 ? probabilityIndex : cleanedLines.length)
        .filter(line => line.length > 0 && !/^(WS|WT)\s+\d{1,4}$/i.test(line));

    const details: SPCWatchDetails = {
        watchNumber,
        type: metadataLines.map(parseWatchType).find(type => type !== 'Unknown') ?? 'Unknown',
        metadataLines,
        probabilities: {
            twoOrMoreTornadoes: null,
            strongTornadoes: null,
            tenOrMoreSevereWindEvents: null,
            windEvents65KnotsOrMore: null,
            tenOrMoreSevereHailEvents: null,
            hailEvents2InchesOrMore: null,
            sixOrMoreCombinedSevereHailWindEvents: null,
        },
        attributes: {
            maxHailInches: null,
            maxWindGustKnots: null,
            maxTopsHundredsFeet: null,
            meanStormMotionVector: null,
            particularlyDangerousSituation: null,
        },
        sourceUrls: getSPCWatchSourceUrls(watchNumber),
    };

    if (probabilityIndex > -1) {
        const probabilityLines = cleanedLines.slice(
            probabilityIndex + 1,
            attributeIndex > -1 ? attributeIndex : cleanedLines.length,
        );

        for (const line of probabilityLines) {
            if (!line || line === '&&' || line === '$$') continue;

            const match = line.match(/^(PROB OF .*?)\s*:\s*(.+)$/i);
            if (!match) continue;

            const field = PROBABILITY_FIELD_MAP[normalizeLine(match[1]).toUpperCase()];
            if (!field) continue;

            details.probabilities[field] = parsePercentageValue(match[2]);
        }
    }

    if (attributeIndex > -1) {
        const attributeLines = cleanedLines.slice(attributeIndex + 1);

        for (const line of attributeLines) {
            if (!line || line === '&&' || line === '$$') continue;

            const match = line.match(/^(.+?)\s*:\s*(.+)$/);
            if (!match) continue;

            const label = normalizeLine(match[1]).toUpperCase();
            const value = normalizeLine(match[2]);

            if (label === 'MAX HAIL /INCHES/') {
                details.attributes.maxHailInches = parseNumericValue(value);
            } else if (label === 'MAX WIND GUSTS SURFACE /KNOTS/') {
                details.attributes.maxWindGustKnots = parseNumericValue(value);
            } else if (label === 'MAX TOPS /X 100 FEET/') {
                details.attributes.maxTopsHundredsFeet = parseNumericValue(value);
            } else if (label === 'MEAN STORM MOTION VECTOR /DEGREES AND KNOTS/') {
                details.attributes.meanStormMotionVector = value || null;
            } else if (label === 'PARTICULARLY DANGEROUS SITUATION') {
                details.attributes.particularlyDangerousSituation = parseBooleanValue(value);
            }
        }
    }

    return details;
}

export function getCachedSPCWatchDetails(watchNumber: number): SPCWatchDetails | null | undefined {
    return watchDetailsCache.get(watchNumber);
}

export async function fetchSPCWatchDetails(watchNumber: number): Promise<SPCWatchDetails | null> {
    if (!Number.isInteger(watchNumber) || watchNumber < 1 || watchNumber > 9999) {
        return null;
    }

    if (watchDetailsCache.has(watchNumber)) {
        return watchDetailsCache.get(watchNumber) ?? null;
    }

    const existingRequest = inFlightWatchRequests.get(watchNumber);
    if (existingRequest) {
        return existingRequest;
    }

    const request = (async () => {
        const paddedWatchNumber = watchNumber.toString().padStart(4, '0');
        const productTextUrl = `https://www.spc.noaa.gov/products/watch/wwp${paddedWatchNumber}.txt`;

        const response = await fetchWithTimeout(productTextUrl, {
            headers: { Accept: 'text/plain' },
            cache: 'no-store',
        });

        if (response.status === 404) {
            watchDetailsCache.set(watchNumber, null);
            return null;
        }

        if (!response.ok) {
            throw new Error(`SPC watch request error: ${response.status} ${response.statusText}`);
        }

        const productText = await response.text();
        if (!productText.trim()) {
            watchDetailsCache.set(watchNumber, null);
            return null;
        }

        const details = parseWatchText(watchNumber, productText);
        watchDetailsCache.set(watchNumber, details);
        return details;
    })().finally(() => {
        inFlightWatchRequests.delete(watchNumber);
    });

    inFlightWatchRequests.set(watchNumber, request);
    return request;
}
