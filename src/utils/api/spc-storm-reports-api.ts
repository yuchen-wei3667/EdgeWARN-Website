import { ExpiringMap } from '../helpers/expiringMap.ts';
import type {
    SPCStormReportFeature,
    SPCStormReportProperties,
    SPCStormReportsGeoJSON,
    SPCStormReportType,
} from '@/types';
import { fetchWithTimeout } from '@edgewarn/web-utils/net';
import { normalizeNullableString, normalizeNumber, normalizeString } from '@edgewarn/web-utils/net';
import { spcFetchUrl } from './spcProxy';

const SPC_STORM_REPORT_URLS: Record<SPCStormReportType, string> = {
    tornado: 'https://www.spc.noaa.gov/climo/reports/today_torn.csv',
    hail: 'https://www.spc.noaa.gov/climo/reports/today_hail.csv',
    wind: 'https://www.spc.noaa.gov/climo/reports/today_wind.csv',
};

const CACHE_TTL_MS = 5 * 60 * 1000;

interface CachedReports {
    timestamp: number;
    data: SPCStormReportsGeoJSON;
}

// Module-global cache is per-browser-tab in the client. Guarded to the browser
// so it can never persist across requests if this module is imported server-side.
const reportsCache = new ExpiringMap<string, CachedReports>();
const isBrowser = typeof window !== 'undefined';

function setCachedReports(value: CachedReports): void {
    if (isBrowser) {
        reportsCache.set('latest', value);
    }
}

function getReportTypeLabel(reportType: SPCStormReportType): string {
    switch (reportType) {
        case 'tornado':
            return 'Tornado';
        case 'hail':
            return 'Hail';
        case 'wind':
            return 'Wind';
    }
}

function getMagnitude(rawMagnitude: string, reportType: SPCStormReportType): string | null {
    const value = normalizeString(rawMagnitude);
    if (!value || value === 'UNK') return null;

    if (reportType === 'hail') {
        const numeric = Number(value);
        if (Number.isFinite(numeric)) {
            return `${(numeric / 100).toFixed(2)} in`;
        }
    }

    if (reportType === 'wind') {
        const numeric = Number(value);
        if (Number.isFinite(numeric)) {
            return `${Math.round(numeric)} mph`;
        }
    }

    if (reportType === 'tornado') {
        return value.startsWith('EF') || value.startsWith('F') ? value : `EF${value}`;
    }

    return value;
}

function parseCsvLine(line: string): string[] {
    const values: string[] = [];
    let current = '';
    let inQuotes = false;

    for (let index = 0; index < line.length; index += 1) {
        const character = line[index];

        if (character === '"') {
            const nextCharacter = line[index + 1];
            if (inQuotes && nextCharacter === '"') {
                current += '"';
                index += 1;
                continue;
            }

            inQuotes = !inQuotes;
            continue;
        }

        if (character === ',' && !inQuotes) {
            values.push(current.trim());
            current = '';
            continue;
        }

        current += character;
    }

    values.push(current.trim());

    if (values.length <= 8) {
        return values;
    }

    return [
        values[0],
        values[1],
        values[2],
        values[3],
        values[4],
        values[5],
        values[6],
        values.slice(7).join(','),
    ];
}

function formatDisplayTime(rawTime: string): string {
    const digits = normalizeString(rawTime).replace(/\D/g, '');
    if (!digits) return 'Unknown';

    const padded = digits.padStart(4, '0').slice(-4);
    return `${padded.slice(0, 2)}:${padded.slice(2, 4)} UTC`;
}

function getValidTime(rawTime: string): string {
    const digits = normalizeString(rawTime).replace(/\D/g, '');
    if (!digits) return '';

    return digits.padStart(4, '0').slice(-4);
}

function buildFeature(
    reportType: SPCStormReportType,
    row: string[],
    index: number,
): SPCStormReportFeature | null {
    if (row.length < 7) return null;

    const lat = normalizeNumber(row[5]);
    const lon = normalizeNumber(row[6]);
    if (lat === null || lon === null) return null;

    const location = normalizeString(row[2]);
    const county = normalizeString(row[3]);
    const state = normalizeString(row[4]);
    const valid = getValidTime(row[0]);
    const displayTime = formatDisplayTime(row[0]);

    const properties: SPCStormReportProperties = {
        reportType,
        reportTypeLabel: getReportTypeLabel(reportType),
        magnitude: getMagnitude(row[1], reportType),
        location,
        county,
        state,
        lat,
        lon,
        comments: normalizeNullableString(row[7]),
        valid,
        displayTime,
    };

    return {
        id: `${reportType}|${valid}|${location}|${county}|${state}|${lat}|${lon}|${index}`,
        type: 'Feature',
        properties,
        geometry: {
            type: 'Point',
            coordinates: [lon, lat],
        },
    };
}

function parseStormReportCsv(csvText: string, reportType: SPCStormReportType): SPCStormReportFeature[] {
    const lines = csvText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

    if (lines.length <= 1) return [];

    return lines
        .slice(1)
        .map((line, index) => buildFeature(reportType, parseCsvLine(line), index))
        .filter((feature): feature is SPCStormReportFeature => Boolean(feature));
}

function sortReports(features: SPCStormReportFeature[]): SPCStormReportFeature[] {
    return [...features].sort((a, b) => {
        const timeA = a.properties.valid;
        const timeB = b.properties.valid;
        if (timeA !== timeB) return timeB.localeCompare(timeA);
        return a.properties.reportType.localeCompare(b.properties.reportType);
    });
}

export async function fetchSPCStormReports(forceRefresh = false): Promise<SPCStormReportsGeoJSON> {
    const cachedReports = reportsCache.get('latest');
    if (!forceRefresh && isBrowser && cachedReports && (Date.now() - cachedReports.timestamp) < CACHE_TTL_MS) {
        return cachedReports.data;
    }

    const settled = await Promise.allSettled(
        (Object.keys(SPC_STORM_REPORT_URLS) as SPCStormReportType[]).map(async (reportType) => {
            const response = await fetchWithTimeout(spcFetchUrl(SPC_STORM_REPORT_URLS[reportType]), {
                headers: { Accept: 'text/csv, text/plain;q=0.9, */*;q=0.8' },
                cache: 'no-store',
            });

            if (!response.ok) {
                throw new Error(`SPC ${reportType} reports request failed: ${response.status} ${response.statusText}`);
            }

            return parseStormReportCsv(await response.text(), reportType);
        }),
    );

    const features: SPCStormReportFeature[] = [];
    let hasSuccess = false;

    settled.forEach((result, index) => {
        const reportType = (Object.keys(SPC_STORM_REPORT_URLS) as SPCStormReportType[])[index];
        if (result.status === 'fulfilled') {
            hasSuccess = true;
            features.push(...result.value);
            return;
        }

        console.warn(`[SPC Storm Reports] Failed to fetch ${reportType} reports:`, result.reason);
    });

    if (!hasSuccess) {
        console.warn('[SPC Storm Reports] All report feeds failed; returning empty collection.');
        const empty = { type: 'FeatureCollection', features: [] } as SPCStormReportsGeoJSON;
        setCachedReports({ timestamp: Date.now(), data: empty });
        return empty;
    }

    const data: SPCStormReportsGeoJSON = {
        type: 'FeatureCollection',
        features: sortReports(features),
    };

    setCachedReports({
        timestamp: Date.now(),
        data,
    });

    return data;
}
