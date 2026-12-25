'use client';

import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { windFromComponents, type Vec2 } from '@edgewarn/web-utils/met';
import { hodographSegments, SOUNDING_KNOTS_PER_MS } from '@edgewarn/web-utils/met/plot';
import { timestampToMs } from '@edgewarn/web-utils/time';
import { useSettings } from '@/hooks/useSettings';
import { compassPoint } from '@/utils/helpers/geo';
import { motionVector, type StormMotion } from '@/utils/nexrad/velocity';
import { profileColumn, profileNumbers, type WindProfile } from '@/utils/nexrad/windProfile';
import { formatClockTime, formatHeightFeet, formatWindKnots } from '@/utils/units/displayUnits';
import { pathOf } from '@/components/Sounding/soundingDraw';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';
import { useNexradStormTrack } from '../../hooks/useNexradStormTrack';
import { useNexradWindProfiles } from '../../hooks/useNexradWindProfiles';
import { useElementSize } from '../radarVolume/useElementSize';
import { LAYER_LABELS, fitHodograph, nearestBarb, timeHeight } from './windProfileModel';
import styles from './windProfile.module.css';

const FEET_PER_METER = 3.280839895;
const MARKER_RADIUS = 4;
const LABEL_GAP = 7;

export interface WindProfileInput {
    siteId: string;
    volumes: readonly NexradVolume[];
    /** The volume on the map, which the profile follows. */
    shownVolumeId: string | null;
    /** The storm motion set by hand for storm-relative velocity, or null to follow the NWS storm track. */
    stormMotion: StormMotion | null;
}

const clockOf = (profile: WindProfile, settings: Parameters<typeof formatClockTime>[1]) => formatClockTime(timestampToMs(profile.volumeId) ?? 0, settings);

function Hodograph({ profile, motion, rightMover, leftMover, height }: {
    profile: WindProfile; motion: Vec2 | null; rightMover: Vec2 | null; leftMover: Vec2 | null;
    /** Height of the wind under the pointer in the time chart, m above the radar. */
    height: number | null;
}) {
    const { settings } = useSettings();
    const boxRef = useRef<HTMLDivElement>(null);
    const { width: size } = useElementSize(boxRef);
    const scene = useMemo(() => {
        const column = profileColumn(profile);
        if (!size || !column) return null;
        const markers = [{ name: 'RM', at: rightMover }, { name: 'LM', at: leftMover }].filter((m): m is { name: string; at: Vec2 } => m.at !== null);
        const { hodograph, origin, rings } = fitHodograph(size, [...profile.levels, ...markers.map((m) => m.at), ...(motion ? [motion] : [])], settings.windSpeedUnit);
        return {
            origin, rings, segments: hodographSegments(hodograph, column).map((s) => ({ layer: s.layer, d: pathOf(s.points) })),
            markers: markers.map(({ name, at }) => ({ name, ...hodograph.point(at.u, at.v) })), point: hodograph.point,
        };
    }, [leftMover, motion, profile, rightMover, settings.windSpeedUnit, size]);
    const level = height === null ? null : profile.levels.find((l) => l.aglM === height) ?? null;
    const cursor = scene && level ? scene.point(level.u, level.v) : null;
    const storm = scene && motion ? scene.point(motion.u, motion.v) : null;

    return (
        <div ref={boxRef} className={styles.hodograph}>
            {scene && (
                <svg width={size} height={size} role="img" aria-label={`Hodograph of ${profile.levels.length} winds`}>
                    <path className={styles.axis} d={`M0 ${scene.origin.y}H${size}M${scene.origin.x} 0V${size}`} />
                    {scene.rings.map((ring) => (
                        <g key={ring.label}>
                            <circle className={styles.ring} cx={scene.origin.x} cy={scene.origin.y} r={ring.r} />
                            {ring.labelX !== null && <text className={styles.ringLabel} x={ring.labelX} y={scene.origin.y + LABEL_GAP}>{ring.label}</text>}
                        </g>
                    ))}
                    {scene.segments.map((s) => <path key={s.layer} className={styles.trace} data-layer={s.layer} d={s.d} />)}
                    {scene.markers.map((m) => (
                        <g key={m.name} className={styles.mover}>
                            <circle cx={m.x} cy={m.y} r={MARKER_RADIUS} />
                            <text x={m.x + LABEL_GAP} y={m.y}>{m.name}</text>
                        </g>
                    ))}
                    {storm && <path className={styles.storm} d={`M${storm.x - 6} ${storm.y}h12M${storm.x} ${storm.y - 6}v12`} />}
                    {cursor && <circle className={styles.cursor} cx={cursor.x} cy={cursor.y} r={MARKER_RADIUS + 1} />}
                </svg>
            )}
        </div>
    );
}

interface Pointed { volumeId: string; level: number }

/** The winds of the last scans by time and height, one column of barbs each. */
function TimeHeightChart({ profiles, profile, pointed, onPoint }: {
    profiles: readonly WindProfile[]; profile: WindProfile; pointed: Pointed | null; onPoint: (pointed: Pointed | null) => void;
}) {
    const { settings } = useSettings();
    const boxRef = useRef<HTMLDivElement>(null);
    const { width, height } = useElementSize(boxRef);
    const chart = useMemo(() => (width && height ? timeHeight(profiles, width, height, settings.heightUnit) : null), [height, profiles, settings.heightUnit, width]);
    const mark = pointed && chart?.barbs.find((b) => profiles[b.profile].volumeId === pointed.volumeId && b.level === pointed.level);
    const onPointer = (event: PointerEvent<HTMLDivElement>) => {
        if (!chart) return;
        const box = event.currentTarget.getBoundingClientRect();
        const nearest = nearestBarb(chart, event.clientX - box.left, event.clientY - box.top);
        onPoint(nearest && { volumeId: profiles[nearest.profile].volumeId, level: nearest.level });
    };
    return (
        <div
            ref={boxRef}
            className={styles.chart}
            onPointerDown={onPointer}
            onPointerMove={onPointer}
            onPointerLeave={(event) => { if (event.pointerType === 'mouse') onPoint(null); }}
        >
            {chart && (
                <svg width={width} height={height} role="img" aria-label={`Winds by height for ${profiles.length} scans, ${clockOf(profiles[0], settings)} to ${clockOf(profiles[profiles.length - 1], settings)}`}>
                    {chart.ticks.map((tick) => (
                        <g key={tick.label}>
                            <line className={styles.ring} x1={chart.plot.left} x2={chart.plot.right} y1={tick.y} y2={tick.y} />
                            <text className={styles.heightLabel} x={chart.plot.left - LABEL_GAP} y={tick.y}>{tick.label}</text>
                        </g>
                    ))}
                    <text className={styles.heightLabel} x={chart.plot.left - LABEL_GAP} y={LABEL_GAP}>{settings.heightUnit === 'm' ? 'km' : 'kft'}</text>
                    {/* Every other time, counted from the newest, so the labels never touch. */}
                    {chart.columns.map((x, i) => ((profiles.length - 1 - i) % 2 === 0 ? (
                        <text key={profiles[i].volumeId} className={styles.timeLabel} data-on={profiles[i] === profile} x={x} y={height - LABEL_GAP}>
                            {clockOf(profiles[i], settings).replace(/\s?[AP]M$/, '')}
                        </text>
                    ) : null))}
                    {chart.barbs.map((b) => (
                        <g key={`${profiles[b.profile].volumeId}-${b.level}`} className={styles.barb} data-layer={b.layer} data-dim={profiles[b.profile] !== profile}>
                            {b.calm ? <circle cx={b.x} cy={b.y} r={2} /> : <path d={b.lines} />}
                            {b.pennants && <path className={styles.pennant} d={b.pennants} />}
                        </g>
                    ))}
                    {mark && <circle className={styles.cursor} cx={mark.x} cy={mark.y} r={MARKER_RADIUS} />}
                </svg>
            )}
        </div>
    );
}

/**
 * The radar's wind profile: the hodograph of the volume on the map with its shear and helicity, over a chart of the last
 * hour of winds by height. Pointing at a time shows that volume's hodograph, so moving along the chart plays the change.
 */
export function WindProfileView({ siteId, volumes, shownVolumeId, stormMotion }: WindProfileInput) {
    const { settings } = useSettings();
    const { status, profiles } = useNexradWindProfiles(siteId, volumes, shownVolumeId, true);
    const { track } = useNexradStormTrack(siteId, volumes, true);
    const [pointed, setPointed] = useState<Pointed | null>(null);

    const given = stormMotion ?? track?.motion ?? null;
    const motion = useMemo(() => { if (!given) return null; const [u, v] = motionVector(given); return { u, v }; }, [given]);
    const profile = profiles.find((p) => p.volumeId === pointed?.volumeId) ?? profiles[profiles.length - 1] ?? null;
    const numbers = useMemo(() => (profile ? profileNumbers(profile, motion) : null), [motion, profile]);
    const pointedLevel = pointed && profile?.volumeId === pointed.volumeId ? profile.levels[pointed.level] ?? null : null;

    if (!profile || !numbers) {
        return (
            <p className={`${styles.root} ${styles.message}`} role="status">
                {status === 'loading' ? 'Reading the wind profile' : status === 'error' ? "Can't reach NOAA" : 'This radar has no wind profile for these scans.'}
            </p>
        );
    }

    const speed = (ms: number | null) => (ms === null ? '–' : formatWindKnots(ms * SOUNDING_KNOTS_PER_MS, settings));
    const helicity = (value: number | null) => (value === null ? '–' : `${Math.round(value)} m²/s²`);
    const wind = (vector: Vec2 | null) => {
        if (!vector) return '–';
        const { dirDeg, speedMs } = windFromComponents(vector.u, vector.v);
        return `${compassPoint(dirDeg)} ${Math.round(dirDeg)}° ${speed(speedMs)}`;
    };
    const heightText = (aglM: number) => formatHeightFeet(aglM * FEET_PER_METER, settings);

    return (
        <div className={styles.root}>
            <div className={styles.summary}>
                <Hodograph
                    profile={profile} motion={motion} rightMover={numbers.rightMover} leftMover={numbers.leftMover}
                    height={pointedLevel?.aglM ?? null}
                />
                <div className={styles.numbers}>
                    <h3 className={styles.time}>{clockOf(profile, settings)}</h3>
                    {profile.levels.length < 2 && <p className={styles.note}>Too little echo to measure the wind.</p>}
                    <dl>
                        <div><dt>Shear 0–1 km</dt><dd>{speed(numbers.shear1Km)}</dd></div>
                        <div><dt>Shear 0–6 km</dt><dd>{speed(numbers.shear6Km)}</dd></div>
                        <div><dt>Helicity 0–1 km</dt><dd>{helicity(numbers.helicity1Km)}</dd></div>
                        <div><dt>Helicity 0–3 km</dt><dd>{helicity(numbers.helicity3Km)}</dd></div>
                        <div><dt>Right mover (RM)</dt><dd>{wind(numbers.rightMover)}</dd></div>
                        <div><dt>{given ? 'Storm motion (+)' : 'Storm motion'}</dt><dd>{given ? wind(motion) : numbers.motion ? 'Right mover' : '–'}</dd></div>
                    </dl>
                </div>
            </div>

            <ul className={styles.key} aria-label="Height above the radar, km">
                {LAYER_LABELS.map((label, i) => <li key={label} data-layer={i}>{label}</li>)}
                <li>km</li>
            </ul>

            <TimeHeightChart profiles={profiles} profile={profile} pointed={pointed} onPoint={setPointed} />

            <p className={styles.readout}>
                {pointedLevel
                    ? `${heightText(pointedLevel.aglM)} up: from ${compassPoint(pointedLevel.fromDeg)} ${pointedLevel.fromDeg}° at ${formatWindKnots(pointedLevel.knots, settings)} (measurements scatter ${formatWindKnots(pointedLevel.rmsKt, settings)})`
                    : profile.levels.length ? `The radar can't measure wind below ${heightText(profile.levels[0].aglM)} here, so 0–1 km shear and helicity often read low.` : ''}
            </p>
        </div>
    );
}
