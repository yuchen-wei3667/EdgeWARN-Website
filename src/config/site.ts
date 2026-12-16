/** Public identity of the site, and the pages search engines should know about. The sitemap lists `SITE_PAGES`. */

import { MODEL_IDS } from '@edgewarn/web-utils/models';
import type { Metadata } from 'next';

export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000';
export const SITE_NAME = 'EdgeWARN';
/** Who runs this deployment: the publisher in search data and the operator named on the Terms page. Set both per deployment. */
export const SITE_PUBLISHER = process.env.NEXT_PUBLIC_SITE_OPERATOR || 'The operator of this site';
/** Where the Terms page tells people to write. Unset: the page shows no email line. */
export const SITE_CONTACT_EMAIL = process.env.NEXT_PUBLIC_SITE_CONTACT_EMAIL || '';
export const MODEL_COUNT = MODEL_IDS.length;

const SHARE_IMAGE = {
    url: '/assets/share-card.jpg',
    width: 1200,
    height: 630,
    alt: 'Weather radar showing a line of severe storms over western Kentucky',
};

export const SITE_PAGES = {
    '/': {
        title: 'EdgeWARN — Free radar, models and warnings',
        description: `Live radar, NWS warnings, storm tracking and ${MODEL_COUNT} forecast models on one map. Free and open source, for the public and emergency responders.`,
    },
    '/interactive-map': {
        title: 'Interactive Map — EdgeWARN',
        description: 'Live MRMS and NEXRAD radar, GOES satellite, storm cells, NWS alerts and forecast models on one interactive map.',
    },
    '/models': {
        title: 'Models — EdgeWARN',
        description: 'Step through deterministic and ensemble forecast model fields by run and forecast hour, anywhere on the map.',
    },
    '/sounding': {
        title: 'Soundings — EdgeWARN',
        description: 'Forecast model soundings for any point, with vertical profiles of the atmosphere from the ground up.',
    },
    '/sounding/raob': {
        title: 'Observed Soundings — EdgeWARN',
        description: 'Observed weather balloon soundings, with vertical profiles of the atmosphere from the ground up.',
    },
    '/dashboard': {
        title: 'Dashboard — EdgeWARN',
        description: 'Current conditions, NWS alerts, radar, severe weather outlooks and the week ahead for your location.',
    },
    '/dashboard/forecast': {
        title: '10-Day — EdgeWARN',
        description: 'Daily highs, lows and conditions for the next 10 days at your location.',
    },
    '/dashboard/hourly': {
        title: 'Hourly — EdgeWARN',
        description: 'Hour-by-hour weather forecast detail for your location.',
    },
    '/dashboard/extreme-weather': {
        title: 'Severe Weather — EdgeWARN',
        description: 'NWS warnings in force and the severe thunderstorm and flooding outlooks for the days ahead.',
    },
    '/dashboard/heat-cold': {
        title: 'Heat & Cold — EdgeWARN',
        description: 'Heat and cold risk by hour at your location, with the peaks in the next 24 hours.',
    },
    '/products': {
        title: 'Advanced Products — EdgeWARN',
        description: 'Open EdgeWARN\'s advanced weather products, starting with the interactive map.',
    },
    '/documentation': {
        title: 'Documentation — EdgeWARN',
        description: 'How the EdgeWARN dashboard and interactive map work, what each layer shows, and where the data comes from.',
    },
    '/privacy': {
        title: 'Privacy — EdgeWARN',
        description: 'What information EdgeWARN may collect when you use the service, how it is used, and your choices.',
    },
    '/terms': {
        title: 'Terms — EdgeWARN',
        description: 'The terms governing use of EdgeWARN\'s websites, maps, dashboards and data products.',
    },
} as const;

type SitePath = keyof typeof SITE_PAGES;

/** Next replaces `openGraph` and `twitter` whole in a child segment, so every page gets the full set. */
export function socialMetadata(path: SitePath): Metadata {
    const { title, description } = SITE_PAGES[path];
    return {
        title,
        description,
        openGraph: { type: 'website', siteName: SITE_NAME, locale: 'en_US', url: path, title, description, images: [SHARE_IMAGE] },
        twitter: { card: 'summary_large_image', title, description, images: [SHARE_IMAGE] },
    };
}

export function pageMetadata(path: SitePath): Metadata {
    return { ...socialMetadata(path), alternates: { canonical: path } };
}
