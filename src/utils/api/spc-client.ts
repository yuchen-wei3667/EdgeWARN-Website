import JSZip from 'jszip';
import { resolveAllowedFeedUrl } from '@edgewarn/web-utils/net';
import { fetchWithTimeout } from '@edgewarn/web-utils/net';
import { activeDiscussionFeatures } from '@edgewarn/web-utils/alerts';
import { concernLabel, extractDiscussionText, parseDiscussionText } from './discussionText';
import { SPC_ORIGIN, spcFetchUrl } from './spcProxy';

interface SpcMcdDiscussionMetrics {
    watch_prob: string | null;
    tornado_intensity: string | null;
    wind_gust: string | null;
    hail_size: string | null;
    valid_time: string | null;
    concerning: string | null;
}

interface SpcMcdDiscussionResponse {
    content: string;
    metrics: SpcMcdDiscussionMetrics;
}

function developmentMcdFeatures(): GeoJSON.Feature[] {
    return [];
}

interface XmlParser {
    parseFromString(source: string, type: 'text/xml'): Document;
}

/** The browser's parser, or xmldom where there is none (the automation route runs this in Node). */
async function xmlParser(): Promise<XmlParser> {
    if (typeof DOMParser !== 'undefined') return new DOMParser();
    const { DOMParser: XmlDomParser } = await import('@xmldom/xmldom');
    return new XmlDomParser() as unknown as XmlParser;
}

function extractNetworkLinks(parser: XmlParser, kmlContent: string): string[] {
    const doc = parser.parseFromString(kmlContent, 'text/xml');
    const links: string[] = [];

    const networkLinks = doc.getElementsByTagName('NetworkLink');
    for (let index = 0; index < networkLinks.length; index++) {
        const networkLink = networkLinks[index];
        const linkElem = networkLink.getElementsByTagName('Link')[0];
        if (!linkElem) continue;

        const hrefElem = linkElem.getElementsByTagName('href')[0];
        if (hrefElem?.textContent) {
            links.push(hrefElem.textContent.trim());
        }
    }

    return links;
}

function parseMCDFeature(parser: XmlParser, kmlContent: string): GeoJSON.Feature | null {
    const doc = parser.parseFromString(kmlContent, 'text/xml');

    const placemarks = doc.getElementsByTagName('Placemark');
    if (placemarks.length === 0) return null;

    const placemark = placemarks[0];
    const nameElem = placemark.getElementsByTagName('name')[0];
    const name = nameElem ? nameElem.textContent?.trim() : 'Unknown MCD';

    const descElem = placemark.getElementsByTagName('description')[0];
    let description = descElem ? descElem.textContent?.trim() : '';

    // Read before flattening: the field ends at its line break.
    const concerning = concernLabel(description?.match(/Concerning\.{3}(.*?)(?:<br|\r?\n|\]\]>|$)/i)?.[1] ?? null);

    if (description) {
        description = description.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
        description = description.replace(/<br\s*\/?>/gi, ' ');
        description = description.replace(/<[/a-z][^>]*>/gi, '');
        description = description.replace(/\s{2,}/g, ' ').trim();
    }

    const polyElem = placemark.getElementsByTagName('Polygon')[0];
    if (!polyElem) return null;

    const coordsElem = polyElem.getElementsByTagName('coordinates')[0];
    if (!coordsElem?.textContent) return null;

    const coordStrings = coordsElem.textContent.trim().split(/\s+/);
    const coordinates: [number, number][] = [];

    for (const coordString of coordStrings) {
        if (!coordString) continue;
        const parts = coordString.split(',');
        if (parts.length < 2) continue;

        const lon = Number.parseFloat(parts[0]);
        const lat = Number.parseFloat(parts[1]);
        if (!Number.isNaN(lon) && !Number.isNaN(lat)) {
            coordinates.push([lon, lat]);
        }
    }

    if (coordinates.length < 4) return null;

    let popupinfo = '';
    const numMatch = name?.match(/\d+/);
    if (numMatch) {
        popupinfo = `https://www.spc.noaa.gov/products/md/md${numMatch[0]}.html`;
    }

    // Deterministic id so React keys are stable across refetches; Math.random()
    // would remount the feature on every poll and break diffing.
    const fallbackId = numMatch
        ? `md-${numMatch[0]}`
        : `md-${coordinates[0][0].toFixed(4)},${coordinates[0][1].toFixed(4)}`;

    return {
        type: 'Feature',
        id: name || fallbackId,
        geometry: {
            type: 'Polygon',
            coordinates: [coordinates],
        },
        properties: {
            name,
            folderpath: description,
            concerning,
            popupinfo,
            objectid: Number.parseInt(numMatch ? numMatch[0] : '0', 10),
        },
    } as GeoJSON.Feature;
}

export async function fetchSpcActiveMesoscaleDiscussions(): Promise<GeoJSON.FeatureCollection> {
    const features: GeoJSON.Feature[] = developmentMcdFeatures();
    let activeMdRes: Response;
    try {
        activeMdRes = await fetchWithTimeout(spcFetchUrl(`${SPC_ORIGIN}/products/md/ActiveMD.kmz`), {
            cache: 'no-store',
        });
    } catch (error) {
        // The local styling fixture should remain usable while offline.
        if (features.length > 0) {
            return { type: 'FeatureCollection', features };
        }
        throw error;
    }

    if (!activeMdRes.ok) {
        return { type: 'FeatureCollection', features };
    }

    const activeMdBuffer = await activeMdRes.arrayBuffer();
    const masterZip = await JSZip.loadAsync(activeMdBuffer);
    const masterKmlFile = Object.values(masterZip.files).find(file => file.name.endsWith('.kml') && !file.dir);

    if (!masterKmlFile) {
        return { type: 'FeatureCollection', features };
    }

    const masterKmlContent = await masterKmlFile.async('text');
    const parser = await xmlParser();
    const mcdUrls = extractNetworkLinks(parser, masterKmlContent);
    const fetchPromises = mcdUrls.map(async (url) => {
        try {
            const secureUrl = resolveAllowedFeedUrl(url);
            if (!secureUrl) return null;
            const response = await fetchWithTimeout(spcFetchUrl(secureUrl), { cache: 'no-store' });
            if (!response.ok) return null;

            const buffer = await response.arrayBuffer();
            const zip = await JSZip.loadAsync(buffer);
            const kmlFile = Object.values(zip.files).find(file => file.name.endsWith('.kml') && !file.dir);
            if (!kmlFile) return null;

            const kmlContent = await kmlFile.async('text');
            return parseMCDFeature(parser, kmlContent);
        } catch {
            return null;
        }
    });

    const results = await Promise.all(fetchPromises);
    for (const feature of results) {
        if (feature) {
            features.push(feature);
        }
    }

    // The feed keeps an MD listed for a while after it expires.
    return activeDiscussionFeatures({ type: 'FeatureCollection', features });
}

export async function fetchSpcMcdDiscussion(url: string, signal?: AbortSignal): Promise<SpcMcdDiscussionResponse> {
    const targetUrl = resolveAllowedFeedUrl(url);
    if (!targetUrl) {
        throw new Error('Refusing to fetch SPC discussion from a non-allow-listed host');
    }

    const response = await fetchWithTimeout(targetUrl, { signal });
    if (!response.ok) {
        throw new Error('Failed to fetch SPC page');
    }

    const discussionText = extractDiscussionText(await response.text());

    const parsed = parseDiscussionText(discussionText, 'spc');

    return {
        content: discussionText,
        metrics: {
            watch_prob: parsed.watchProbability === null ? null : `${parsed.watchProbability}%`,
            tornado_intensity: parsed.peaks.tornado,
            wind_gust: parsed.peaks.wind,
            hail_size: parsed.peaks.hail,
            valid_time: parsed.validText,
            concerning: concernLabel(parsed.concerning),
        },
    };
}
