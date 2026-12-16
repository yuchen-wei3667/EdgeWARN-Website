'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';

const NAV_LINKS = [
    { href: '/dashboard', label: 'Dashboard' },
    { href: '/products', label: 'Advanced' },
];

export default function HomepageNav() {
    const navRef = useRef<HTMLElement>(null);
    const pathname = usePathname();
    const [mobileOpen, setMobileOpen] = useState(false);

    useEffect(() => {
        const handlePointerDown = (event: PointerEvent) => {
            if (!navRef.current?.contains(event.target as Node)) setMobileOpen(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setMobileOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, []);

    const closeMenu = () => setMobileOpen(false);

    return (
        <nav ref={navRef} className="ew-home-nav" aria-label="Primary navigation">
            <div className="ew-home-nav__inner">
                <Link href="/" className="ew-home-nav__brand" onClick={closeMenu}>
                    <Image src="/assets/EdgeWARN-2026.png" alt="" width={34} height={34} priority />
                    <span>EdgeWARN</span>
                </Link>
                <button
                    type="button"
                    className="ew-home-nav__mobile-toggle"
                    aria-expanded={mobileOpen}
                    aria-controls="homepage-mobile-menu"
                    aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
                    onClick={() => setMobileOpen(open => !open)}
                >
                    {mobileOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
                </button>
                <div id="homepage-mobile-menu" className={`ew-home-nav__links ${mobileOpen ? 'ew-home-nav__links--open' : ''}`}>
                    {NAV_LINKS.map(({ href, label }) => (
                        <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined} onClick={closeMenu}>
                            {label}
                        </Link>
                    ))}
                </div>
            </div>
        </nav>
    );
}
