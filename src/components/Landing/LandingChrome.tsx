import Image from 'next/image';
import Link from 'next/link';
import { SITE_PUBLISHER } from '@/config/site';
import { trackEvent } from '@/utils/analytics';

/**
 * The landing's nav and footer, shared by every page drawn in the landing's style (the homepage and the 404).
 * Both render inside `.ew-landing` and take their look from landing.css.
 */

export const openDashboard = (source: string) => () => trackEvent('home_open_dashboard', { source });

/** `home` is where the wordmark goes: the top of the page on the homepage, the homepage elsewhere. */
export function LandingNav({ home, modelCount }: { home: string; modelCount: number }) {
    return (
        <nav className="top" aria-label="EdgeWARN">
            <div className="row">
                <Link className="wordmark" href={home}><Image src="/landing/edgewarn-logo.png" alt="" width={34} height={34} priority /><span>EdgeWARN</span></Link>
                <div className="links">
                    <div className="pm"><button type="button" aria-haspopup="true">Products</button>
                        <div className="pm-menu">
                            <Link href="/interactive-map"><b>Interactive map</b><span>Radar, warnings and storms on one map</span></Link>
                            <Link href="/models"><b>Models</b><span>{modelCount} forecast models, side by side</span></Link>
                            <Link href="/sounding"><b>Soundings</b><span>Observed and modeled, from the ground up</span></Link>
                            <Link href="/products" onClick={() => trackEvent('home_open_products', { source: 'nav_menu' })}><b>All products</b><span>Everything EdgeWARN offers</span></Link>
                        </div>
                    </div>
                </div>
                <Link className="btn on-dark" href="/dashboard" onClick={openDashboard('nav')}>Open dashboard</Link>
            </div>
        </nav>
    );
}

export function LandingFooter() {
    return (
        <footer><div className="in"><span>© {new Date().getFullYear()} {SITE_PUBLISHER}. EdgeWARN is an open-source project.</span><nav aria-label="Project"><Link href="/documentation">Documentation</Link><Link href="/privacy">Privacy</Link><Link href="/terms">Terms</Link><a href="https://github.com/ewsofficial" target="_blank" rel="noopener noreferrer">GitHub</a></nav></div></footer>
    );
}
