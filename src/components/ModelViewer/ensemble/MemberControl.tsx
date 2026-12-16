'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { firstMember, memberIds, memberLabel } from '@edgewarn/web-utils/models';
import type { useModelViewer } from '../useModelViewer';
import { useMemberAvailability } from './useMemberAvailability';
import styles from '../ModelViewer.module.css';

/** The member picker sits beside the product selector; bracket shortcuts remain available. */
export function MemberControl({ viewer }: { viewer: ReturnType<typeof useModelViewer> }) {
    const { dataset, member, selected, activeSteps, activeIndex, product } = viewer;
    const availability = useMemberAvailability(dataset, selected?.initMs, activeSteps[activeIndex]?.minutes, product === 'member');
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [active, setActive] = useState<number | null>(null);
    const root = useRef<HTMLDivElement>(null);
    const menuId = useId();
    useEffect(() => {
        if (!open) return;
        const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) { setOpen(false); setQuery(''); setActive(null); } };
        document.addEventListener('pointerdown', away);
        return () => document.removeEventListener('pointerdown', away);
    }, [open]);
    if (!dataset.ensemble) return null;
    const current = member ?? firstMember(dataset.ensemble);
    const term = query.trim().toLowerCase();
    const matches = memberIds(dataset.ensemble).filter(id => memberLabel(id).toLowerCase().includes(term) || String(id).includes(term));
    const available = matches.filter(id => availability?.[id] !== 'no');
    const close = () => { setOpen(false); setQuery(''); setActive(null); };
    const choose = (id: number) => { viewer.setMember(id); close(); };
    return <div className={styles.memberPicker} ref={root} data-tour="models-member">
        <input className={styles.memberInline} role="combobox" aria-label="Ensemble member" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? menuId : undefined} aria-activedescendant={open && active !== null && available.includes(active) ? `${menuId}-${active}` : undefined}
            value={open ? query : memberLabel(current)} placeholder={memberLabel(current)}
            onFocus={() => { setQuery(''); setOpen(true); }}
            onClick={() => { if (!open) { setQuery(''); setOpen(true); } }}
            onBlur={event => { if (!root.current?.contains(event.relatedTarget)) close(); }}
            onChange={event => { setQuery(event.target.value); setActive(null); setOpen(true); }}
            onKeyDown={event => {
                if (event.key === 'Escape' && open) { event.stopPropagation(); close(); }
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault(); setOpen(true);
                    if (!available.length) return;
                    const index = active === null ? -1 : available.indexOf(active);
                    const next = event.key === 'ArrowDown' ? Math.min(index + 1, available.length - 1) : index <= 0 ? available.length - 1 : index - 1;
                    setActive(available[next]);
                }
                if (event.key === 'Enter' && open && available.length) { event.preventDefault(); choose(active !== null && available.includes(active) ? active : available[0]); }
                if (event.key === 'Tab') close();
            }} />
        <ChevronDown className={styles.memberChevron} aria-hidden="true" />
        {open && <div className={styles.memberMenu}>
            <div className={styles.memberResults} id={menuId} role="listbox" aria-label="Ensemble members">
                {matches.map(id => <div key={id} id={`${menuId}-${id}`} role="option" className={styles.memberOption} aria-selected={id === current} aria-disabled={availability?.[id] === 'no'} data-active={id === active} onMouseDown={event => event.preventDefault()} onClick={() => { if (availability?.[id] !== 'no') choose(id); }}>
                    {memberLabel(id)}{availability?.[id] === 'no' ? ' · not out yet' : availability?.[id] === 'error' ? ' · availability unknown' : ''}
                </div>)}
            </div>
            {matches.length === 0 && <p className={styles.costLine} role="status">No members match.</p>}
        </div>}
    </div>;
}
