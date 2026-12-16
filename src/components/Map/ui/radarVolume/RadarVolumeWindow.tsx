'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import type { Colormap } from '@/types';
import { milesOf } from '@edgewarn/web-utils/mrms';
import { VOLUME_FIELDS, fieldInfo, type VolumeField } from '@edgewarn/web-utils/mrms';
import type { RadarVolumeApi, VolumeLook } from '../../hooks/useRadarVolume';
import { ProfileView } from './ProfileView';
import { VolumeView } from './VolumeView';
import { buildFieldScale } from './volumeColor';
import { clockOf } from './volumeStatus';
import { getSettings } from '@/hooks/useSettings';
import styles from './radarVolume.module.css';

const LOOKS: ReadonlyArray<{ id: VolumeLook; label: string }> = [
    { id: 'volume', label: 'Volume' },
    { id: 'shells', label: 'Shells' },
    { id: 'slices', label: 'Slices' },
];

const HIDE_BELOW_RANGE = { min: 5, max: 50, step: 5 } as const;
const STRETCH_RANGE = { min: 1, max: 5, step: 0.5 } as const;

const FIELD_TAG: Record<VolumeField, string> = { reflectivity: 'Z', zdr: 'ZDR', rhohv: 'ρHV' };

interface RadarVolumeWindowProps {
    volume: RadarVolumeApi;
    colormaps: Colormap[];
}

/** The scan time(s) shown beside the window title: each field's actual scan, not the timeline frame. */
export function scanSubtitle(volume: RadarVolumeApi): string | undefined {
    const { scans, field, tab, box } = volume;
    const primary = scans[field];
    if (!primary) return undefined;
    const units = getSettings();
    const parts = [`${volume.station ? `${volume.station.siteId} ` : ''}${FIELD_TAG[field]} ${clockOf(primary.stamp, units)}`];
    const mask = scans.reflectivity;
    if (tab === '3d' && box && fieldInfo(field).dualPol && mask && mask.stamp.slice(9) !== primary.stamp.slice(9)) parts.push(`Z ${clockOf(mask.stamp, units)}`);
    return parts.join(' · ');
}

/** The Radar volume window body: Profile and 3D tabs, one field switch, and the plot for the tab in front. */
export function RadarVolumeWindow({ volume, colormaps }: RadarVolumeWindowProps) {
    const { line, box, tab, setTab, field, setField, look, setLook, hideBelow, setHideBelow, stretch, setStretch, removeLine, removeBox, timeNote } = volume;
    const fieldScale = useMemo(() => buildFieldScale(field, colormaps), [field, colormaps]);
    const reflScale = useMemo(() => buildFieldScale('reflectivity', colormaps), [colormaps]);
    const [readout, setReadout] = useState('');
    const [seen3d, setSeen3d] = useState(false);
    const barRef = useRef<HTMLSpanElement | null>(null);
    const showReadout = useCallback((text: string) => setReadout(text), []);

    // The 3D view is created the first time its tab shows, then kept (hidden) so the camera and GPU data survive tab switches.
    const is3d = tab === '3d';
    if (is3d && !seen3d) setSeen3d(true);
    if (!box && seen3d) setSeen3d(false);

    useEffect(() => {
        barRef.current?.style.setProperty('--rv-gradient', fieldScale.gradient);
    }, [fieldScale.gradient, tab]);

    if (!line && !box) {
        return (
            <div className={`${styles.window} ${styles.empty}`}>
                <span>Draw on the map to see inside a storm.</span>
                <span><kbd>V</kbd> draws a line for a vertical profile. <kbd>B</kbd> draws a box for a 3D view.</span>
            </div>
        );
    }

    const tabs = [
        line && { id: 'profile' as const, label: `Profile · ${milesOf(line.lengthM).toFixed(1)} mi`, remove: removeLine, removeLabel: 'Remove the profile line' },
        box && { id: '3d' as const, label: `3D · ${milesOf(box.widthM).toFixed(0)}×${milesOf(box.heightM).toFixed(0)} mi`, remove: removeBox, removeLabel: 'Remove the 3D box' },
    ].filter((entry): entry is NonNullable<typeof entry> => !!entry);

    const units = fieldScale.units ? ` · ${fieldScale.units}` : '';
    return (
        <div className={styles.window}>
            <div className={styles.tabs} role="tablist" aria-label="Radar volume views">
                {tabs.map((entry) => (
                    <span key={entry.id} className={styles.tabGroup} data-selected={tab === entry.id}>
                        <button type="button" role="tab" aria-selected={tab === entry.id} className={styles.tab} onClick={() => setTab(entry.id)}>{entry.label}</button>
                        <button type="button" className={styles.tabClose} onClick={entry.remove} aria-label={entry.removeLabel} title={entry.removeLabel}>
                            <X aria-hidden="true" />
                        </button>
                    </span>
                ))}
            </div>
            <div className={styles.content}>
                <div className={styles.controls}>
                    <div className={styles.seg} role="group" aria-label="Field">
                        {VOLUME_FIELDS.map((info) => (
                            <button key={info.id} type="button" className={styles.segButton} aria-pressed={field === info.id} title={info.label} onClick={() => setField(info.id)}>{info.shortLabel}</button>
                        ))}
                    </div>
                    {is3d && (
                        <div className={styles.seg} role="group" aria-label="Look">
                            {LOOKS.map((entry) => (
                                <button key={entry.id} type="button" className={styles.segButton} aria-pressed={look === entry.id} onClick={() => setLook(entry.id)}>{entry.label}</button>
                            ))}
                        </div>
                    )}
                </div>
                {tab === 'profile' && line && <ProfileView volume={volume} scale={fieldScale} onReadout={showReadout} />}
                {(seen3d || is3d) && box && <VolumeView volume={volume} fieldScale={fieldScale} reflScale={reflScale} visible={is3d} />}
                {timeNote?.kind === 'paused' && <p className={styles.note}>Paused at {timeNote.at} · follows when playback stops</p>}
                {timeNote?.kind === 'latest' && <p className={styles.note}>Latest observed scan</p>}
                <div className={styles.foot}>
                    <div className={styles.colorbar}>
                        <span ref={barRef} className={styles.colorbarFill} />
                        <span className={styles.colorbarLabels}>
                            <span>{fieldScale.min}</span>
                            <span>{fieldInfo(field).label}{units}</span>
                            <span>{fieldScale.max}</span>
                        </span>
                    </div>
                    {is3d && (
                        <div className={styles.sliders}>
                            <div className={styles.control}>
                                <label htmlFor="rv-hide-below">Hide below <output>{hideBelow} dBZ</output></label>
                                <input id="rv-hide-below" type="range" {...HIDE_BELOW_RANGE} value={hideBelow} onChange={(event) => setHideBelow(Number(event.target.value))} />
                            </div>
                            <div className={styles.control}>
                                <label htmlFor="rv-stretch">Height stretch <output>{stretch}×</output></label>
                                <input id="rv-stretch" type="range" {...STRETCH_RANGE} value={stretch} onChange={(event) => setStretch(Number(event.target.value))} />
                            </div>
                        </div>
                    )}
                </div>
                {tab === 'profile' && <div className={styles.readout} data-empty={readout === ''} aria-live="off">{readout || 'Hover the profile to read values'}</div>}
            </div>
        </div>
    );
}


/** The reset-view button for the window's title bar (3D tab only). */
export function ResetViewButton({ onClick }: { onClick: () => void }) {
    return (
        <button type="button" className={styles.iconButton} onClick={onClick} aria-label="Reset view" title="Reset view">
            <RotateCcw aria-hidden="true" />
        </button>
    );
}
