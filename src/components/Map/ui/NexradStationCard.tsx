'use client';

import type { NexradCardState, NexradProduct } from '@/types';
import { Wind, X } from 'lucide-react';
import { LiveAnnouncer } from '../a11y/LiveAnnouncer';
import { receivedLabel } from './receivedLabel';
import { StationMenu } from './station/StationMenu';
import { VelocityControls } from './station/VelocityControls';
import styles from './station/stationCard.module.css';

interface NexradStationCardProps {
    cardState: NexradCardState | null;
    /** Why nothing new is arriving (waiting for the next scan, station offline, NOAA unreachable); null when all is well. */
    receivingText?: string | null;
    /** The Receiving state in words, announced when it changes (see receivingAnnouncement). */
    announcement?: string;
    /** The full-width colour scale strip is showing along the bottom edge (no timeline bar), so the card sits above it. */
    aboveScaleStrip?: boolean;
    windProfileOpen: boolean;
    onToggleWindProfile: () => void;
}

function Received({ value }: { value: number | null }) {
    const { text, loading } = receivedLabel(value);
    return text ? <span className={styles.received} data-state={loading ? 'loading' : text === 'Loaded' ? 'loaded' : 'waiting'}>{text}</span> : null;
}

/** The scan on screen in a line: its time, which scan of the tilt it is, and what is still to come. */
function scanText(acquisition: NexradCardState['acquisition']): string {
    if (!acquisition) return 'Loading scan';
    const { time, repeat, arriving, provisional, folds } = acquisition;
    return [
        `Scan ${time}`,
        repeat,
        // Raw velocity needs no words: the Dealias switch below already says it is off.
        folds === 'nws' && 'Dealiased by NWS',
        arriving && 'Arriving',
        provisional && 'Waiting for the Doppler cut',
    ].filter(Boolean).join(' · ');
}

/** The open station (desktop): its scan, and what the radar shows of it. */
export function NexradStationCard({ cardState, receivingText = null, announcement = '', aboveScaleStrip = false, windProfileOpen, onToggleWindProfile }: NexradStationCardProps) {
    if (!cardState) return null;
    const { site, selection, productOptions, productGroup, velocity, elevationOptions, acquisition } = cardState;
    const scan = scanText(acquisition);

    return (
        <div className={styles.dock}>
            <section className={styles.card} data-above-strip={aboveScaleStrip} aria-label={`Radar station ${site.id}`}>
                <div className={styles.grid}>
                    <div className={styles.identity}>
                        <div className={styles.title} title={site.name}><strong>{site.id}</strong> {site.name}</div>
                        <div className={styles.scan} title={scan}>{scan}</div>
                        {receivingText && <div className={styles.warning} title={receivingText}>{receivingText}</div>}
                        <LiveAnnouncer text={announcement} />
                    </div>
                    <StationMenu
                        label="Product"
                        options={productOptions}
                        value={productGroup}
                        emptyText="Product"
                        onChange={(value) => cardState.onProductChange(value as NexradProduct)}
                    />
                    <StationMenu
                        label="Tilt"
                        options={elevationOptions.map((option) => ({ value: option.value, label: option.label, disabled: option.disabled, detail: <Received value={option.received} /> }))}
                        value={selection.elevation ?? ''}
                        emptyText={elevationOptions.length ? 'Tilt' : 'Reading scan'}
                        onChange={cardState.onElevationChange}
                    />
                    <div className={styles.actions}>
                        <button type="button" onClick={onToggleWindProfile} className={styles.action} aria-pressed={windProfileOpen} aria-label="Wind profile" title="Wind profile">
                            <Wind aria-hidden="true" />
                        </button>
                        <button type="button" onClick={cardState.onClose} className={styles.action} aria-label={`Close station ${site.id}`} title="Close station">
                            <X aria-hidden="true" />
                        </button>
                    </div>
                    {velocity && <VelocityControls velocity={velocity} onProductChange={cardState.onProductChange} />}
                </div>
            </section>
        </div>
    );
}
