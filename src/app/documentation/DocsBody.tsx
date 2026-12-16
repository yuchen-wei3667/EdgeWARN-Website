'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { PHONE_QUERY } from '@/components/Dashboard/breakpoints';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import styles from './documentation.module.css';

export interface DocsSection {
    id: string;
    label: string;
}

/** Parts of the desktop map screen, each a link to the section that explains it. */
const ANATOMY = [
    { part: 'rail', href: '#map', label: 'Side rail' },
    { part: 'window', href: '#layers', label: 'Map layers window' },
    { part: 'station', href: '#nexrad', label: 'Station radar' },
    { part: 'tools', href: '#tools', label: 'Map tools' },
    { part: 'timeline', href: '#timeline', label: 'Timeline and playback' },
];

/**
 * The map diagram and the contents beside the article. On a computer the contents stay in view and
 * mark the section being read; on a phone they fold into "On this page" above the article and the
 * diagram, which shows the desktop map, is left out.
 */
export function DocsBody({ sections, children }: { sections: DocsSection[]; children: ReactNode }) {
    const phone = useMediaQuery(PHONE_QUERY);
    const [current, setCurrent] = useState(sections[0]?.id);

    useEffect(() => {
        const targets = sections.map(({ id }) => document.getElementById(id)).filter((el): el is HTMLElement => el !== null);
        // The section crossing the upper third of the viewport is the one being read.
        const observer = new IntersectionObserver((entries) => {
            const hit = entries.find((entry) => entry.isIntersecting);
            if (hit) setCurrent(hit.target.id);
        }, { rootMargin: '-20% 0px -70% 0px' });
        for (const target of targets) observer.observe(target);
        return () => observer.disconnect();
    }, [sections]);

    const list = (
        <ol className={styles.tocList}>
            {sections.map(({ id, label }) => (
                <li key={id}>
                    <a href={`#${id}`} className={styles.tocLink} aria-current={current === id ? 'location' : undefined}>{label}</a>
                </li>
            ))}
        </ol>
    );

    return (
        <>
            {!phone && (
                <nav className={styles.anatomy} aria-label="Parts of the map screen">
                    <span className={styles.anatomyRail} />
                    <span className={styles.anatomyWindow} />
                    <span className={styles.anatomyTool} />
                    <span className={styles.anatomyTimeline} />
                    {ANATOMY.map(({ part, href, label }) => (
                        <a key={part} href={href} className={styles.anatomyTag} data-part={part}>{label}</a>
                    ))}
                </nav>
            )}
            <div className={styles.layout} data-phone={phone}>
                {phone ? (
                    <details className={styles.toc}>
                        <summary className={styles.tocSummary}>
                            On this page
                            <ChevronDown aria-hidden="true" className={styles.tocChevron} />
                        </summary>
                        {list}
                    </details>
                ) : (
                    <nav className={styles.toc} aria-label="On this page">{list}</nav>
                )}
                {children}
            </div>
        </>
    );
}
