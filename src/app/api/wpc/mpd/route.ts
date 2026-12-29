import JSZip from 'jszip';
import { DOMParser, type Element } from '@xmldom/xmldom';
import { NextResponse } from 'next/server';
import type { WpcMpdProperties } from '@/utils/api/wpc-mpd-client';

// MPDs change infrequently; cache the heavy KMZ fan-out for 5 minutes.
export const revalidate = 300;

const WPC_MPD_LIST_URL = 'https://www.wpc.ncep.noaa.gov/metwatch/metwatch_mpd.php';
const WPC_MPD_KMZ_BASE_URL = 'https://www.wpc.ncep.noaa.gov/kml/mpd';
const WPC_BASE_URL = 'https://www.wpc.ncep.noaa.gov';
const WPC_FETCH_TIMEOUT_MS = 5_000;

function toAbsoluteUrl(url: string): string {
    return new URL(url, WPC_BASE_URL).toString();
}

function normalizeMpdNumber(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '0000';
    const digits = String(value).match(/\d+/)?.[0] ?? '0';
    return digits.padStart(4, '0');
}

function parseCoordinateRing(text: string): [number, number][] {
    const coordinates: [number, number][] = [];

    for (const pair of text.trim().split(/\s+/)) {
        const [lonRaw, latRaw] = pair.split(',');
        const lon = Number.parseFloat(lonRaw);
        const lat = Number.parseFloat(latRaw);
        if (!Number.isNaN(lon) && !Number.isNaN(lat)) {
            coordinates.push([lon, lat]);
        }
    }

    if (coordinates.length > 0) {
        const [firstLon, firstLat] = coordinates[0];
        const [lastLon, lastLat] = coordinates[coordinates.length - 1];
        if (firstLon !== lastLon || firstLat !== lastLat) {
            coordinates.push([firstLon, firstLat]);
        }
    }

    return coordinates;
}

function stripTags(value: string): string {
    return value
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractDescriptionFields(descriptionHtml: string): Record<string, string> {
    const fields: Record<string, string> = {};
    const rowRegex = /<tr[^>]*>\s*<td[^>]*>\s*([^<]+?)\s*<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<\/tr>/gi;
    let match: RegExpExecArray | null = rowRegex.exec(descriptionHtml);

    while (match) {
        const key = stripTags(match[1] ?? '');
        const rawValue = match[2] ?? '';

        if (key) {
            if (key === 'MPD') {
                const hrefMatch = rawValue.match(/href="([^"]+)"/i) ?? rawValue.match(/href='([^']+)'/i);
                const href = hrefMatch?.[1]?.trim();
                fields[key] = href ? toAbsoluteUrl(href) : stripTags(rawValue);
            } else {
                fields[key] = stripTags(rawValue);
            }
        }

        match = rowRegex.exec(descriptionHtml);
    }

    return fields;
}

function getTextContentByTagName(element: Element, tagName: string): string {
    const node = element.getElementsByTagName(tagName)[0];
    return node?.textContent?.trim() ?? '';
}

function parsePlacemark(placemark: Element): GeoJSON.Feature | null {
    const descriptionHtml = getTextContentByTagName(placemark, 'description');
    const fields = extractDescriptionFields(descriptionHtml);

    const discussionUrl = fields.MPD || null;
    const mpdNumber = normalizeMpdNumber(fields.MPDNumber ?? discussionUrl?.match(/mcd(\d{4})\.html/i)?.[1]);
    const polygons: number[][][][] = [];
    const polygonNodes = placemark.getElementsByTagName('Polygon');

    for (let polygonIndex = 0; polygonIndex < polygonNodes.length; polygonIndex += 1) {
        const polygon = polygonNodes[polygonIndex];
        if (!polygon) continue;

        const outerBoundary = polygon.getElementsByTagName('outerBoundaryIs')[0];
        const outerCoordinates = outerBoundary?.getElementsByTagName('coordinates')[0]?.textContent;
        if (!outerCoordinates) continue;

        const outerRing = parseCoordinateRing(outerCoordinates);
        if (outerRing.length < 4) continue;

        const rings: number[][][] = [outerRing];
        const innerBoundaries = polygon.getElementsByTagName('innerBoundaryIs');
        for (let innerIndex = 0; innerIndex < innerBoundaries.length; innerIndex += 1) {
            const innerBoundary = innerBoundaries[innerIndex];
            const innerCoordinates = innerBoundary?.getElementsByTagName('coordinates')[0]?.textContent;
            if (!innerCoordinates) continue;

            const innerRing = parseCoordinateRing(innerCoordinates);
            if (innerRing.length >= 4) {
                rings.push(innerRing);
            }
        }

        polygons.push(rings);
    }

    if (polygons.length === 0) return null;

    const geometry: GeoJSON.Polygon | GeoJSON.MultiPolygon = polygons.length === 1
        ? { type: 'Polygon', coordinates: polygons[0] }
        : { type: 'MultiPolygon', coordinates: polygons };

    return {
        type: 'Feature',
        id: `wpc-mpd-${mpdNumber}`,
        geometry,
        properties: {
            name: `WPC MPD #${mpdNumber}`,
            mpdNumber,
            validStart: fields.ValidStart || null,
            validEnd: fields.ValidEndTi || null,
            issueTime: fields.IssueTime || null,
            forecaster: fields.Forecaster || null,
            mpdType: fields.MPDType || null,
            wfo: fields.WFO || null,
            rfc: fields.RFC || null,
            discussionUrl,
            areaUnits: fields.Area_Units || null,
            area: fields.Area || null,
        } satisfies WpcMpdProperties,
    };
}

function parseMpdNumbers(html: string): string[] {
    const unique = new Set<string>();
    const matches = html.matchAll(/metwatch_mpd_multi\.php\?md=(\d{1,4})/gi);

    for (const match of matches) {
        const rawNumber = match[1];
        if (rawNumber) {
            unique.add(normalizeMpdNumber(rawNumber));
        }
    }

    return Array.from(unique).sort();
}

async function fetchMpdKml(mpdNumber: string): Promise<GeoJSON.Feature | null> {
    const response = await fetch(`${WPC_MPD_KMZ_BASE_URL}/MPD_${mpdNumber}_final.kmz`, {
        next: { revalidate: 300 },
        signal: AbortSignal.timeout(WPC_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
        return null;
    }

    const buffer = await response.arrayBuffer();
    const zip = await JSZip.loadAsync(buffer);
    const kmlFile = Object.values(zip.files).find((file) => file.name.endsWith('.kml') && !file.dir);
    if (!kmlFile) {
        return null;
    }

    const kmlText = await kmlFile.async('text');
    const kmlDocument = new DOMParser().parseFromString(kmlText, 'text/xml');
    const placemark = kmlDocument.getElementsByTagName('Placemark')[0];
    if (!placemark) {
        return null;
    }

    return parsePlacemark(placemark);
}

async function loadActiveMpdGeoJson(): Promise<GeoJSON.FeatureCollection> {
    const listingResponse = await fetch(WPC_MPD_LIST_URL, {
        next: { revalidate: 300 },
        signal: AbortSignal.timeout(WPC_FETCH_TIMEOUT_MS),
    });
    if (!listingResponse.ok) {
        return { type: 'FeatureCollection', features: [] };
    }

    const listingHtml = await listingResponse.text();
    const mpdNumbers = parseMpdNumbers(listingHtml);
    if (mpdNumbers.length === 0) {
        return { type: 'FeatureCollection', features: [] };
    }

    const results = await Promise.allSettled(mpdNumbers.map((mpdNumber) => fetchMpdKml(mpdNumber)));
    const features: GeoJSON.Feature[] = [];

    for (const result of results) {
        if (result.status === 'fulfilled' && result.value) {
            features.push(result.value);
        }
    }

    return {
        type: 'FeatureCollection',
        features,
    };
}

export async function GET() {
    try {
        const data = await loadActiveMpdGeoJson();
        return NextResponse.json(data, {
            headers: {
                'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
            },
        });
    } catch (error) {
        console.error('[WPC MPD API] Failed to load active discussions:', error);
        return NextResponse.json(
            { type: 'FeatureCollection', features: [] },
            {
                status: 200,
                headers: {
                    // Don't cache the empty error fallback for long.
                    'Cache-Control': 'no-store, max-age=0',
                },
            },
        );
    }
}
