'use client';

import { useId, useMemo, useState } from 'react';
import { dendriticGrowthZone, heightAglAt, precipitationPanel, stormRelativeProfile, stormSlinky, thetaEProfile, type TemperatureLayer } from '@edgewarn/web-utils/met';
import { hodographLayerIndex } from '@edgewarn/web-utils/met/plot';
import type { Column, SoundingAnalysis } from '@/utils/sounding/types';
import { formatNumber, NO_VALUE } from './soundingModel';
import { pathOf } from './soundingDraw';
import styles from './Sounding.module.css';

interface Props {
    column: Column;
    analysis: SoundingAnalysis | null;
    /** The level under the Skew-T or hodograph pointer; the height insets draw it too. */
    cursorP?: number | null;
}

type InsetKind = 'slinky' | 'thetae' | 'srwind' | 'stp' | 'winter';
const INSETS: readonly { kind: InsetKind; label: string }[] = [
    { kind: 'slinky', label: 'Storm slinky' },
    { kind: 'thetae', label: 'Theta-e v. pressure' },
    { kind: 'srwind', label: 'SR wind v. height' },
    { kind: 'stp', label: 'STP ingredients' },
    { kind: 'winter', label: 'Winter precipitation' },
];
const DEFAULT_SLOTS: readonly InsetKind[] = ['slinky', 'thetae', 'srwind', 'stp'];

const W = 300;
const H = 220;
const MARGIN = { left: 44, right: 12, top: 14, bottom: 26 };
const PLOT = { w: W - MARGIN.left - MARGIN.right, h: H - MARGIN.top - MARGIN.bottom };
const px = (share: number): number => MARGIN.left + share * PLOT.w;
const py = (share: number): number => MARGIN.top + share * PLOT.h;

const KNOTS_PER_MS = 1.943844;
const METRES_PER_FOOT = 0.3048;
const MM_PER_INCH = 25.4;
const SR_MAX_KT = 80;
const SR_TOP_KM = 14;
const SR_TICKS_KM = [0, 4, 8, 12] as const;
const SR_TICKS_KT = [0, 20, 40, 60, 80] as const;
const SR_CLASSIC_KT = { from: 40, to: 60, lowKm: 9, highKm: 11 } as const;
const THETA_PAD_K = 3;
const THETA_TOP_HPA = 500;
const THETA_BOTTOM_HPA = 1000;
const THETA_PRESSURES_HPA = [500, 700, 850, 1000] as const;
const THETA_TICKS = 3;
const SLINKY_REACH = 0.42;
const SLINKY_RADIUS = { from: 3, step: 0.35 } as const;
/** Thompson et al. (2012) effective-layer STP terms; each bar's tick sits at 1, the scale runs to 2. */
const STP_SCALE = 2;
const STP_ROW = { first: 30, step: 34, height: 12, label: 8 } as const;
const STP_BAR_X = 118;

function stpTerms(analysis: SoundingAnalysis): { label: string; value: number | null }[] {
    const ml = analysis.parcels.ml;
    const k = analysis.kinematics;
    const lcl = ml.lclZagl;
    const cin = ml.cin;
    const ebwd = k.ebwd;
    return [
        { label: 'ML CAPE / 1500', value: ml.cape === null ? null : ml.cape / 1500 },
        { label: 'ML LCL term', value: lcl === null ? null : lcl < 1000 ? 1 : lcl > 2000 ? 0 : (2000 - lcl) / 1000 },
        { label: 'Eff SRH / 150', value: k.esrh === null ? null : k.esrh / 150 },
        { label: 'EBWD term', value: ebwd === null ? null : ebwd < 12.5 ? 0 : ebwd > 30 ? 1.5 : ebwd / 20 },
        { label: 'ML CIN term', value: cin === null ? null : cin > -50 ? 1 : cin < -200 ? 0 : (200 + cin) / 150 },
    ];
}

const layerText = (layers: readonly TemperatureLayer[]): string => (layers.length === 0
    ? 'None'
    : layers.map((l) => `${l.kind === 'warm' ? 'Warm' : 'Cold'} ${formatNumber(l.baseFtMsl * METRES_PER_FOOT, 0)}–${formatNumber(l.topFtMsl * METRES_PER_FOOT, 0)} m`).join(', '));

/** The insets under the hodograph: four slots, each showing the inset its menu picks, as SHARPpy lets its insets be swapped. */
export function PlateInsets({ column, analysis, cursorP = null }: Props) {
    const baseId = useId();
    const [slots, setSlots] = useState<InsetKind[]>(() => [...DEFAULT_SLOTS]);
    const storm = analysis?.kinematics.stormMotion ?? null;
    const parcel = analysis?.parcels.mu ?? null;

    const slinky = useMemo(() => (storm && parcel ? stormSlinky(column, parcel, storm) : null), [column, storm, parcel]);
    const theta = useMemo(() => thetaEProfile(column), [column]);
    const sr = useMemo(() => (storm ? stormRelativeProfile(column, storm) : []), [column, storm]);
    const growth = useMemo(() => dendriticGrowthZone(column), [column]);
    const precip = useMemo(() => precipitationPanel(column), [column]);

    const slinkyReach = slinky ? Math.max(1, ...slinky.points.map((p) => Math.hypot(p.x, p.y))) : 1;
    const slinkyPoints = slinky
        ? slinky.points.map((p, i) => ({
            x: W / 2 + (p.x / slinkyReach) * W * SLINKY_REACH,
            y: H / 2 - (p.y / slinkyReach) * H * SLINKY_REACH,
            r: SLINKY_RADIUS.from + i * SLINKY_RADIUS.step,
            layer: hodographLayerIndex(p.zM),
        }))
        : [];

    const thetaMin = Math.min(...theta.map((t) => t.thetaEK)) - THETA_PAD_K;
    const thetaMax = Math.max(...theta.map((t) => t.thetaEK)) + THETA_PAD_K;
    const thetaX = (k: number): number => px((k - thetaMin) / (thetaMax - thetaMin));
    const thetaY = (p: number): number => py((Math.log(p) - Math.log(THETA_TOP_HPA)) / (Math.log(THETA_BOTTOM_HPA) - Math.log(THETA_TOP_HPA)));
    const thetaPath = theta.length > 1 ? pathOf(theta.map((t) => ({ x: thetaX(t.thetaEK), y: thetaY(t.pHpa) }))) : '';
    const srX = (kt: number): number => px(Math.min(1, kt / SR_MAX_KT));
    const srY = (km: number): number => py(1 - km / SR_TOP_KM);
    const srPath = sr.length > 1 ? pathOf(sr.map((s) => ({ x: srX(s.speedMs * KNOTS_PER_MS), y: srY(s.zKm) }))) : '';

    const cursorKm = cursorP === null ? null : heightAglAt(column, cursorP) / 1000;
    const thetaCursor = cursorP !== null && cursorP >= THETA_TOP_HPA && cursorP <= THETA_BOTTOM_HPA ? thetaY(cursorP) : null;
    const srCursor = cursorKm !== null && Number.isFinite(cursorKm) && cursorKm >= 0 && cursorKm <= SR_TOP_KM ? srY(cursorKm) : null;
    const terms = analysis ? stpTerms(analysis) : [];

    const body = (kind: InsetKind) => {
        switch (kind) {
            case 'slinky':
                return (
                    <svg className={styles.insetSvg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={slinky ? `Storm slinky, updraft tilted ${Math.round(slinky.tiltDeg)} degrees` : 'Storm slinky, no updraft'}>
                        <path className={styles.insetAxis} d={`M0 ${H / 2}H${W}M${W / 2} 0V${H}`} />
                        {slinkyPoints.map((p, i) => <circle key={i} className={styles.slinkyRing} data-layer={p.layer ?? undefined} cx={p.x} cy={p.y} r={p.r} />)}
                        <text className={styles.insetLabel} x={W - 8} y={H - 10} textAnchor="end">{slinky ? `tilt ${Math.round(slinky.tiltDeg)}°` : 'no updraft'}</text>
                    </svg>
                );
            case 'thetae':
                return (
                    <svg className={styles.insetSvg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Equivalent potential temperature against pressure">
                        <rect className={styles.insetFrame} x={px(0)} y={py(0)} width={PLOT.w} height={PLOT.h} />
                        {THETA_PRESSURES_HPA.map((p) => <text key={p} className={styles.insetTick} x={MARGIN.left - 6} y={thetaY(p)} textAnchor="end">{p}</text>)}
                        {theta.length > 1 && Array.from({ length: THETA_TICKS }, (_, k) => thetaMin + ((k + 0.5) / THETA_TICKS) * (thetaMax - thetaMin)).map((k) => (
                            <text key={k} className={styles.insetTick} x={thetaX(k)} y={H - 8} textAnchor="middle">{Math.round(k)}</text>
                        ))}
                        {thetaPath && <path className={styles.insetLine} d={thetaPath} />}
                        {thetaCursor !== null && <path className={styles.insetCursor} d={`M${px(0)} ${thetaCursor}H${px(1)}`} />}
                        <text className={styles.insetUnit} x={px(1) - 4} y={py(0) + 14} textAnchor="end">θe K · hPa</text>
                    </svg>
                );
            case 'srwind':
                return (
                    <svg className={styles.insetSvg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Storm-relative wind against height">
                        <rect className={styles.insetFrame} x={px(0)} y={py(0)} width={PLOT.w} height={PLOT.h} />
                        <rect className={styles.insetBand} x={srX(SR_CLASSIC_KT.from)} y={srY(SR_CLASSIC_KT.highKm)} width={srX(SR_CLASSIC_KT.to) - srX(SR_CLASSIC_KT.from)} height={srY(SR_CLASSIC_KT.lowKm) - srY(SR_CLASSIC_KT.highKm)} />
                        <text className={styles.insetUnit} x={srX((SR_CLASSIC_KT.from + SR_CLASSIC_KT.to) / 2)} y={srY(SR_CLASSIC_KT.highKm) - 4} textAnchor="middle">classic</text>
                        {SR_TICKS_KM.map((km) => <text key={km} className={styles.insetTick} x={MARGIN.left - 6} y={srY(km)} textAnchor="end">{km}</text>)}
                        {SR_TICKS_KT.map((kt) => <text key={kt} className={styles.insetTick} x={srX(kt)} y={H - 8} textAnchor="middle">{kt}</text>)}
                        {srPath && <path className={styles.insetSr} d={srPath} />}
                        {srCursor !== null && <path className={styles.insetCursor} d={`M${px(0)} ${srCursor}H${px(1)}`} />}
                        <text className={styles.insetUnit} x={px(1) - 4} y={py(0) + 14} textAnchor="end">kt · km AGL</text>
                    </svg>
                );
            case 'stp':
                return (
                    <svg className={styles.insetSvg} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Effective-layer STP ${formatNumber(analysis?.composites.stpEff ?? null, 1)} and its five terms`}>
                        {terms.map((term, i) => {
                            const y = STP_ROW.first + i * STP_ROW.step;
                            const width = term.value === null ? 0 : Math.max(0, Math.min(1, term.value / STP_SCALE)) * (W - STP_BAR_X - MARGIN.right);
                            return (
                                <g key={term.label}>
                                    <text className={styles.insetTick} x={8} y={y + STP_ROW.height / 2}>{term.label}</text>
                                    <rect className={styles.stpTrack} x={STP_BAR_X} y={y} width={W - STP_BAR_X - MARGIN.right} height={STP_ROW.height} />
                                    <rect className={styles.stpBar} data-full={term.value !== null && term.value >= 1} x={STP_BAR_X} y={y} width={width} height={STP_ROW.height} />
                                    <path className={styles.stpTick} d={`M${STP_BAR_X + (W - STP_BAR_X - MARGIN.right) / STP_SCALE} ${y - 3}v${STP_ROW.height + 6}`} />
                                </g>
                            );
                        })}
                        <text className={styles.insetLabel} x={8} y={H - 10}>STP (eff) {formatNumber(analysis?.composites.stpEff ?? null, 1)} = product</text>
                    </svg>
                );
            case 'winter':
                return (
                    <dl className={styles.insetList}>
                        <div><dt>Best guess</dt><dd data-strong="true">{precip.bestGuess}</dd></div>
                        <div><dt>Initial phase</dt><dd>{precip.initialPhase === 'none' ? 'No precipitation layer' : precip.initialPhase === 'snow' ? 'Snow' : 'Rain'}</dd></div>
                        <div><dt>DGZ −12 to −17 °C</dt><dd>{growth ? `${formatNumber(growth.baseFtMsl * METRES_PER_FOOT, 0)}–${formatNumber(growth.topFtMsl * METRES_PER_FOOT, 0)} m MSL` : NO_VALUE}</dd></div>
                        <div><dt>DGZ RH, mixing ratio</dt><dd>{growth ? `${formatNumber(growth.meanRh, 0, ' %')}, ${formatNumber(growth.meanMixingGkg, 1, ' g/kg')}` : NO_VALUE}</dd></div>
                        <div><dt>DGZ PW</dt><dd>{growth ? formatNumber(growth.pwIn === null ? null : growth.pwIn * MM_PER_INCH, 1, ' mm') : NO_VALUE}</dd></div>
                        {growth?.oprh !== null && growth?.oprh !== undefined && <div><dt>DGZ OPRH</dt><dd>{formatNumber(growth.oprh, 1)}</dd></div>}
                        <div><dt>Temperature layers</dt><dd>{layerText(precip.temperatureLayers)}</dd></div>
                        <div><dt>Wet-bulb layers</dt><dd>{layerText(precip.wetBulbLayers)}</dd></div>
                    </dl>
                );
        }
    };

    return (
        <div className={styles.insets}>
            {slots.map((kind, slot) => (
                <figure key={slot} className={styles.inset}>
                    <figcaption className={styles.insetHead}>
                        <label className={styles.visuallyHidden} htmlFor={`${baseId}-${slot}`}>Inset {slot + 1}</label>
                        <select
                            id={`${baseId}-${slot}`}
                            className={styles.insetPick}
                            value={kind}
                            onChange={(event) => setSlots((current) => current.map((k, i) => (i === slot ? event.target.value as InsetKind : k)))}
                        >
                            {INSETS.map((option) => <option key={option.kind} value={option.kind}>{option.label}</option>)}
                        </select>
                    </figcaption>
                    <div className={styles.insetBody}>{body(kind)}</div>
                </figure>
            ))}
        </div>
    );
}
