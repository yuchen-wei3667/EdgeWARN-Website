import type { MetadataRoute } from 'next';
import { SITE_PAGES, SITE_URL } from '@/config/site';

// No lastModified: nothing records when a page's content last changed, and a build date would be wrong.
export default function sitemap(): MetadataRoute.Sitemap {
    return Object.keys(SITE_PAGES).map(path => ({ url: new URL(path, SITE_URL).href }));
}
