'use client';

import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { NWSAlertFeature } from '@/types';
import { extractSevereHazards } from '@edgewarn/web-utils/alerts';
import { useBackToClose } from '@/components/Dashboard/hooks/useBackToClose';
import { nwsParagraphs } from '@/components/Dashboard/utils/nwsText';
import { dayClock } from '@/components/Dashboard/utils/timeLabels';
import homeStyles from '@/components/Dashboard/home/home.module.css';
import styles from './AlertDetailsModal.module.css';
import { validDateString } from '@/utils/helpers/format';

interface AlertDetailsModalProps {
    isOpen: boolean;
    feature: NWSAlertFeature | null;
    onClose: () => void;
    timeZone?: string;
    /** Open scrolled to the instructions ("What to do now"). */
    focusSection?: 'instruction';
}

/**
 * One NWS alert in full, on the dashboard's Briefing tokens. A native modal dialog: it stays centred, enters with
 * a small scale and fade, leaves faster than it came, and Escape, the backdrop, the close button and Back close it.
 */
export default function AlertDetailsModal({ isOpen, feature, onClose, timeZone, focusSection }: AlertDetailsModalProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const instructionRef = useRef<HTMLElement>(null);
    const titleId = useId();
    // The last alert stays rendered while the dialog animates out.
    const [shown, setShown] = useState(feature);
    if (feature && feature !== shown) setShown(feature);
    const open = isOpen && !!feature;
    useBackToClose(open, onClose);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (open && !dialog.open) {
            dialog.showModal();
            if (focusSection === 'instruction' && instructionRef.current) {
                instructionRef.current.scrollIntoView({ block: 'start' });
                instructionRef.current.focus({ preventScroll: true });
            }
        } else if (!open && dialog.open) {
            dialog.close();
        }
    }, [open, focusSection]);

    // The page behind a modal does not scroll.
    useEffect(() => {
        if (!open) return;
        const root = document.documentElement;
        const previous = root.style.overflow;
        root.style.overflow = 'hidden';
        return () => { root.style.overflow = previous; };
    }, [open]);

    if (typeof document === 'undefined' || !shown) return null;

    const props = shown.properties;
    const { wind, hail, tornadoConfirmation } = extractSevereHazards(shown);
    const hazards = [
        tornadoConfirmation === 'confirmed' ? 'Tornado: confirmed' : tornadoConfirmation === 'radar-indicated' ? 'Tornado: radar-indicated' : null,
        wind ? `Wind: ${wind}` : null,
        hail ? `Hail: ${hail}` : null,
    ].filter((line): line is string => !!line);
    const effective = validDateString(props.onset) ?? validDateString(props.effective);
    const ends = validDateString(props.ends) ?? validDateString(props.expires);
    const onBackdrop = (event: MouseEvent<HTMLDialogElement>) => {
        // A click on the dialog element itself (not its content) lands on the backdrop.
        if (event.target === event.currentTarget) onClose();
    };

    return createPortal(
        <dialog
            ref={dialogRef}
            className={`${homeStyles.briefing} ${styles.dialog}`}
            aria-labelledby={titleId}
            onCancel={event => { event.preventDefault(); onClose(); }}
            onClick={onBackdrop}
        >
            <div className={styles.panel}>
                <header className={styles.head}>
                    <div>
                        <h2 id={titleId}>{props.event}</h2>
                        <p>{[ends ? `Until ${dayClock(ends, timeZone)}` : null, props.senderName || 'National Weather Service'].filter(Boolean).join(' · ')}</p>
                    </div>
                    <button type="button" className={`${styles.close} ${homeStyles.press}`} onClick={onClose} aria-label={`Close ${props.event}`}>
                        <X aria-hidden="true" />
                    </button>
                </header>
                <div className={styles.body}>
                    <dl className={styles.facts}>
                        {effective && <div><dt>Starts</dt><dd>{dayClock(effective, timeZone)}</dd></div>}
                        {ends && <div><dt>Ends</dt><dd>{dayClock(ends, timeZone)}</dd></div>}
                        {props.areaDesc && <div><dt>Areas</dt><dd>{props.areaDesc}</dd></div>}
                    </dl>
                    {hazards.length > 0 && (
                        <section className={styles.section}>
                            <h3>Hazards</h3>
                            {hazards.map(line => <p key={line}>{line}</p>)}
                        </section>
                    )}
                    {props.instruction && (
                        <section className={styles.section} id="instruction" ref={instructionRef} tabIndex={-1} aria-label="What to do">
                            <h3>What to do</h3>
                            {nwsParagraphs(props.instruction).map(text => <p key={text}>{text}</p>)}
                        </section>
                    )}
                    {props.description && (
                        <section className={styles.section}>
                            <h3>Details</h3>
                            {nwsParagraphs(props.description).map(text => <p key={text}>{text}</p>)}
                        </section>
                    )}
                </div>
            </div>
        </dialog>,
        document.body,
    );
}
