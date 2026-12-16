'use client';

import { useMemo } from 'react';
import { convertMetersPerSecond, hazardType, windFromComponents } from '@edgewarn/web-utils/met';
import type { Column, ParcelKey, SoundingAnalysis, Vec2 } from '@/utils/sounding/types';
import { formatNumber, formatTemp, NO_VALUE, PARCEL_KEYS, type SoundingUnits } from './soundingModel';
import { plateExtras } from './plateExtras';
import styles from './Sounding.module.css';

interface Props {
    column: Column;
    analysis: SoundingAnalysis | null;
    units: SoundingUnits;
    parcel: ParcelKey;
    /** Picks the parcel the Skew-T traces; without it the parcel rows are plain text. */
    onParcel?: (parcel: ParcelKey) => void;
}

const PARCEL_LABELS: Record<ParcelKey, string> = { sb: 'SB', ml: 'ML', mu: 'MU', eff: 'EFF' };
/** What `hazardType` names, in words: STP 4+, STP 1+, STP 0.5+ with SCP 1+, SHIP 1+ or SCP 4+, SCP 1+ or MUCAPE 500 with 15 m/s shear. */
const HAZARD_NAMES: Record<string, string> = {
    'PDS TOR': 'Particularly dangerous tornado setup', TOR: 'Tornadoes possible', 'MRGL TOR': 'Marginal tornado setup',
    SVR: 'Severe thunderstorms possible', 'MRGL SVR': 'Marginal severe setup', NONE: 'No hazard type flagged',
};

/** The usual lines past which a value counts as significant for severe weather (SPC mesoanalysis conventions). */
const NOTABLE = {
    cape: 1000, dcape: 1000, lapse: 7, srh01: 100, srh03: 250, esrh: 150, shearMs: 20, ebwdMs: 20,
    stp: 1, scp: 1, ship: 1, dcp: 2, ehi: 1, wndg: 1, esp: 1,
} as const;

const FAHRENHEIT_PER_C = 9 / 5;
const tone = (value: number | null, line: number): 'notable' | undefined => (value !== null && Number.isFinite(value) && value >= line ? 'notable' : undefined);

/**
 * SHARPpy's text panels, stacked for the right-hand column: the hazard, the parcels and thermodynamics, the kinematics and the
 * composites. Every heading names its units, so the cells carry numbers only.
 */
export function SharpPanel({ column, analysis, units, parcel, onParcel }: Props) {
    const extras = useMemo(() => (analysis ? plateExtras(column, analysis) : null), [column, analysis]);
    if (!analysis || !extras) return <p className={styles.note}>No analysis for this valid time.</p>;
    const { kinematics: k, thermo: t, composites: c, parcels } = analysis;
    const wind = units.windSpeedUnit;
    const speed = (ms: number | null): string => (ms === null ? NO_VALUE : formatNumber(convertMetersPerSecond(ms, wind), 0));
    const vector = (vec: Vec2 | null): string => {
        if (!vec) return NO_VALUE;
        const { speedMs, dirDeg } = windFromComponents(vec.u, vec.v);
        return `${formatNumber(dirDeg, 0)}° / ${speed(speedMs)}`;
    };
    const lapse = (value: number | null): string => formatNumber(value === null ? null : value * (units.tempUnit === 'F' ? FAHRENHEIT_PER_C : 1), 1);
    const hazard = hazardType(analysis);

    const thermo: { label: string; value: string; tone?: 'notable' }[] = [
        { label: 'PW', value: formatNumber(t.pw, 1, ' mm') },
        { label: 'K index', value: formatNumber(t.k, 0) },
        { label: 'Total totals', value: formatNumber(t.tt, 0) },
        { label: 'Showalter', value: formatNumber(t.showalter, 0) },
        { label: 'DCAPE', value: formatNumber(t.dcape, 0, ' J/kg'), tone: tone(t.dcape, NOTABLE.dcape) },
        { label: 'ML 3 km CAPE', value: formatNumber(extras.cape03Ml, 0, ' J/kg') },
        { label: 'Normalized CAPE', value: formatNumber(extras.ncape, 2) },
        { label: 'Theta-e index', value: formatNumber(extras.tei, 0, ' K') },
        { label: 'Freezing level', value: formatNumber(t.frzZagl, 0, ' m') },
        { label: 'Wet-bulb zero', value: formatNumber(t.wbzZagl, 0, ' m') },
        { label: 'Mean mixing ratio', value: formatNumber(extras.meanMixing, 1, ' g/kg') },
        { label: 'Surface RH', value: formatNumber(extras.sfcRh, 0, ' %') },
        { label: 'Low RH', value: formatNumber(extras.lowRh, 0, ' %') },
        { label: 'Mid RH', value: formatNumber(extras.midRh, 0, ' %') },
        { label: 'ESP', value: formatNumber(extras.esp, 1), tone: tone(extras.esp, NOTABLE.esp) },
        { label: 'WNDG', value: formatNumber(extras.wndg, 1), tone: tone(extras.wndg, NOTABLE.wndg) },
    ];
    const lapseRates = [
        { label: '0–3 km', value: t.lr03 }, { label: '3–6 km', value: t.lr36 }, { label: '850–500', value: t.lr85 },
        { label: '700–500', value: t.lr75 }, { label: 'Max 2 km (2–6 km)', value: extras.maxLapse },
    ];
    const motions = [
        { label: 'Bunkers right', value: vector(k.bunkersRight), side: 'right' },
        { label: 'Bunkers left', value: vector(k.bunkersLeft), side: 'left' },
        { label: 'Storm motion used', value: vector(k.stormMotion) },
        { label: 'Corfidi downshear', value: vector(extras.corfidiDown) },
        { label: 'Corfidi upshear', value: vector(extras.corfidiUp) },
        { label: '0–6 km mean wind', value: vector(k.meanWind06) },
        { label: '4–6 km SR wind', value: speed(extras.sr46) },
        { label: 'BRN shear', value: formatNumber(extras.brnShear, 0, ' m²/s²') },
        { label: 'Critical angle', value: formatNumber(k.criticalAngle, 0, '°') },
    ];
    const composites = [
        { label: 'STP (effective)', value: c.stpEff, digits: 1, line: NOTABLE.stp },
        { label: 'STP (fixed)', value: c.stpFixed, digits: 1, line: NOTABLE.stp },
        { label: 'Supercell (SCP)', value: c.scp, digits: 1, line: NOTABLE.scp },
        { label: 'Left supercell', value: extras.scpLeft, digits: 1, line: Infinity },
        { label: 'SHIP', value: c.ship, digits: 1, line: NOTABLE.ship },
        { label: 'Derecho (DCP)', value: extras.dcp, digits: 1, line: NOTABLE.dcp },
        { label: 'EHI 0–1 km', value: c.ehi01, digits: 1, line: NOTABLE.ehi },
        { label: 'EHI 0–3 km', value: c.ehi03, digits: 1, line: NOTABLE.ehi },
        { label: 'BRN', value: c.brn, digits: 0, line: Infinity },
    ];

    return (
        <div className={styles.side} aria-label="Sounding parameters">
            <section className={styles.sideHazard} aria-label="Possible hazard type">
                <span className={styles.hazardBadge} data-none={hazard === 'NONE'}>{hazard}</span>
                <span className={styles.hazardText}>{HAZARD_NAMES[hazard] ?? 'Possible hazard type'}</span>
            </section>

            <section className={styles.sideSection} aria-label="Parcels and thermodynamics">
                <h2 className={styles.sideHeading}>Thermodynamics <small>CAPE, CIN J/kg · heights m AGL{onParcel ? ' · pick a parcel to trace it' : ''}</small></h2>
                <table className={styles.sideTable}>
                    <thead>
                        <tr><th scope="col">Parcel</th><th scope="col">CAPE</th><th scope="col">CIN</th><th scope="col">LCL</th><th scope="col">LI</th><th scope="col">LFC</th><th scope="col">EL</th></tr>
                    </thead>
                    <tbody>
                        {PARCEL_KEYS.map((key) => {
                            const p = parcels[key];
                            return (
                                <tr key={key} data-on={key === parcel}>
                                    <th scope="row">
                                        {onParcel
                                            ? <button type="button" className={styles.parcelPick} aria-pressed={key === parcel} onClick={() => onParcel(key)}>{PARCEL_LABELS[key]}</button>
                                            : PARCEL_LABELS[key]}
                                    </th>
                                    <td data-tone={tone(p.cape, NOTABLE.cape)}>{formatNumber(p.cape, 0)}</td>
                                    <td>{formatNumber(p.cin, 0)}</td>
                                    <td>{formatNumber(p.lclZagl, 0)}</td>
                                    <td>{formatNumber(p.li === null ? null : p.li * (units.tempUnit === 'F' ? FAHRENHEIT_PER_C : 1), 0)}</td>
                                    <td>{formatNumber(p.lfcZagl, 0)}</td>
                                    <td>{formatNumber(p.elZagl, 0)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                <dl className={styles.sideGrid} data-columns="2">
                    {thermo.map((row) => <div key={row.label}><dt>{row.label}</dt><dd data-tone={row.tone}>{row.value}</dd></div>)}
                </dl>
                <h3 className={styles.sideSubheading}>Lapse rates <small>°{units.tempUnit}/km</small></h3>
                <dl className={styles.sideGrid} data-columns="3">
                    {lapseRates.map((row) => <div key={row.label}><dt>{row.label}</dt><dd data-tone={tone(row.value, NOTABLE.lapse)}>{lapse(row.value)}</dd></div>)}
                </dl>
                <p className={styles.sideFoot}>Surface {formatTemp(column.surface.t, units.tempUnit, 0)} / {formatTemp(column.surface.td, units.tempUnit, 0)}</p>
            </section>

            <section className={styles.sideSection} aria-label="Kinematics">
                <h2 className={styles.sideHeading}>Kinematics <small>SRH m²/s² · winds {wind}</small></h2>
                <table className={styles.sideTable}>
                    <thead>
                        <tr><th scope="col">Layer</th><th scope="col">SRH</th><th scope="col">Shear</th><th scope="col">Mean wind</th><th scope="col">SR wind</th></tr>
                    </thead>
                    <tbody>
                        {extras.layers.map((row, index) => {
                            const srhLine = [NOTABLE.srh01, NOTABLE.srh03, NOTABLE.esrh][index] ?? Infinity;
                            const shearLine = index === 3 ? NOTABLE.shearMs : index === 6 ? NOTABLE.ebwdMs : Infinity;
                            return (
                                <tr key={row.label}>
                                    <th scope="row">{row.label}</th>
                                    <td data-tone={tone(row.srh, srhLine)}>{formatNumber(row.srh, 0)}</td>
                                    <td data-tone={tone(row.shear, shearLine)}>{speed(row.shear)}</td>
                                    <td>{vector(row.mean)}</td>
                                    <td>{speed(row.srw)}</td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
                <dl className={styles.sideGrid} data-columns="3">
                    {motions.map((row) => <div key={row.label}><dt>{row.label}</dt><dd data-side={row.side}>{row.value}</dd></div>)}
                </dl>
            </section>

            <section className={styles.sideSection} aria-label="Composite parameters">
                <h2 className={styles.sideHeading}>Composites <small>amber: past the usual significant-severe line</small></h2>
                <dl className={styles.sideGrid} data-columns="3">
                    {composites.map((row) => <div key={row.label}><dt>{row.label}</dt><dd data-tone={tone(row.value, row.line)}>{formatNumber(row.value, row.digits)}</dd></div>)}
                </dl>
            </section>
        </div>
    );
}
