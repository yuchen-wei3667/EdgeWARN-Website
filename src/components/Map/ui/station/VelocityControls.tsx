'use client';

import { startTransition, useCallback, useId, useOptimistic, useRef, useState, type CSSProperties } from 'react';
import { ChevronsUpDown, MoveUp } from 'lucide-react';
import type { NexradProduct, NexradStormMotionState, NexradVelocityState } from '@/types';
import { Segmented } from '@/components/UI/Controls/Segmented';
import { useSettings } from '@/hooks/useSettings';
import { compassPoint } from '@/utils/helpers/geo';
import { formatWindKnots } from '@/utils/units/displayUnits';
import { NEXRAD_VELOCITY_PRODUCTS, type NexradVelocityProduct } from '../../layers/nexrad/nexradProducts';
import { StormMotionPanel } from './StormMotionPanel';
import { useDismiss } from './useDismiss';
import styles from './stationCard.module.css';

const MODE_LABELS: Record<NexradVelocityProduct, string> = { VRADH: 'Radial', SRV: 'Storm relative', AZSHR: 'Shear' };
const MODES = NEXRAD_VELOCITY_PRODUCTS.map((value) => ({ value, label: MODE_LABELS[value] }));

function motionText({ source, value }: NexradStormMotionState, units: Parameters<typeof formatWindKnots>[1]): string {
    if (source === 'loading') return 'Reading storm track';
    if (source === 'none') return 'No storms tracked';
    if (source === 'unavailable') return 'Set storm motion';
    return `From ${compassPoint(value.fromDeg)} at ${formatWindKnots(value.knots, units)}`;
}

/** The storm motion in words, opening the dial above it. */
function StormMotionButton({ motion }: { motion: NexradStormMotionState }) {
    const { settings } = useSettings();
    const [open, setOpen] = useState(false);
    const panelId = useId();
    const rootRef = useRef<HTMLDivElement>(null);
    const close = useCallback(() => setOpen(false), []);
    useDismiss(open, rootRef, close);
    const moving = motion.value.knots > 0;
    return (
        <div ref={rootRef} className={styles.motionMenu}>
            <button
                type="button"
                className={styles.control}
                aria-controls={panelId}
                aria-expanded={open}
                aria-label={`Storm motion: ${motionText(motion, settings)}`}
                onClick={() => setOpen((was) => !was)}
            >
                {moving && (
                    <MoveUp className={styles.heading} style={{ '--nx-heading': (motion.value.fromDeg + 180) % 360 } as CSSProperties} aria-hidden="true" />
                )}
                <span className={styles.controlText}>{motionText(motion, settings)}</span>
                <ChevronsUpDown className={styles.chevron} aria-hidden="true" />
            </button>
            {/* Not a dialog: the map's shortcuts keep working while the dial is open. */}
            <div id={panelId} className={`${styles.popover} ${styles.motionPopover}`} data-open={open} inert={!open}>
                <StormMotionPanel motion={motion} />
            </div>
        </div>
    );
}

interface VelocityControlsProps {
    velocity: NexradVelocityState;
    onProductChange: (product: NexradProduct) => void;
    /** `bar`: one line in the station card. `sheet`: stacked, with the dial open, for the phone's station sheet. */
    layout?: 'bar' | 'sheet';
}

/**
 * How velocity is shown: as the radar sees it, relative to the storms, or as shear across the beam, with the one option
 * each has. The switch and the toggle move at once; the map's own update follows as a transition.
 */
export function VelocityControls({ velocity, onProductChange, layout = 'bar' }: VelocityControlsProps) {
    const [product, showProduct] = useOptimistic(velocity.product as NexradVelocityProduct);
    const [dealias, showDealias] = useOptimistic(velocity.dealias);
    const pickProduct = (next: NexradVelocityProduct) => {
        if (next !== product) startTransition(() => { showProduct(next); onProductChange(next); });
    };
    const setDealias = (on: boolean) => startTransition(() => { showDealias(on); velocity.onDealiasChange(on); });

    return (
        <div className={styles.velocity} data-layout={layout}>
            <div className={styles.modes} style={{ '--nx-index': MODES.findIndex((mode) => mode.value === product) } as CSSProperties}>
                <span className={styles.thumb} aria-hidden="true" />
                <Segmented label="Velocity shown" value={product} options={MODES} onChange={pickProduct} classNames={{ group: styles.modeGroup, option: styles.mode }} />
            </div>
            {product === 'VRADH' && (
                <button type="button" role="switch" aria-checked={dealias} className={styles.toggle} onClick={() => setDealias(!dealias)}>
                    <span>Dealias</span>
                    <span className={styles.track} aria-hidden="true"><span className={styles.knob} /></span>
                </button>
            )}
            {product === 'SRV' && (layout === 'sheet' ? <StormMotionPanel motion={velocity.motion} /> : <StormMotionButton motion={velocity.motion} />)}
            {product === 'AZSHR' && <p className={styles.note}>Yellow to red cyclonic, blue anticyclonic</p>}
        </div>
    );
}
