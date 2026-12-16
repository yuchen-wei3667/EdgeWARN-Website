import LandingPage from '@/components/Landing/LandingPage';
import { landingSora } from '@/components/Landing/landingFont';
import { MODEL_COUNT, pageMetadata, SITE_NAME, SITE_PAGES, SITE_PUBLISHER, SITE_URL } from '@/config/site';

export const metadata = pageMetadata('/');

// Tells search engines the site's name and who publishes it. Built from constants only, so safe to inline.
const STRUCTURED_DATA = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: SITE_URL,
    description: SITE_PAGES['/'].description,
    publisher: {
        '@type': 'Organization',
        name: SITE_PUBLISHER,
        url: SITE_URL,
        logo: `${SITE_URL}/assets/EdgeWARN-2026.png`,
        sameAs: ['https://github.com/ewsofficial'],
    },
});

export default function Home() {
    return (
        <>
            <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: STRUCTURED_DATA }} />
            <LandingPage fontClassName={landingSora.variable} modelCount={MODEL_COUNT} />
        </>
    );
}
