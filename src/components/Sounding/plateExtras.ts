import {
    bulkShear, fieldAt, heightAglAt, helicity, lapseRateHeight, meanWind, pressureAtAgl, saturationVapourPressure, scp, thetaEProfile,
} from '@edgewarn/web-utils/met';
import type { Column, SoundingAnalysis, Vec2 } from '@/utils/sounding/types';

/**
 * The rows of SHARPpy's text panels that `analyzeSounding` does not return, computed from the same column and analysis.
 * Each follows SHARPpy's definition in `sharptab/params.py` or `winds.py` as closely as the shared science allows; every value
 * is null when the column cannot define it. Nothing here is a placeholder.
 */

const KNOTS_PER_MS = 1.943844;
/** SHARPpy samples layer means of relative humidity and mixing ratio every this many hPa. */
const SAMPLE_STEP_HPA = 5;
const LOW_RH_DEPTH_HPA = 150;
const MID_RH_TOP_HPA = 350;
const MEAN_MIXING_DEPTH_HPA = 100;
const TEI_DEPTH_HPA = 400;
const MAX_LAPSE_FROM_M = 2000;
const MAX_LAPSE_TO_M = 6000;
const MAX_LAPSE_DEPTH_M = 2000;
const MAX_LAPSE_STEP_M = 250;
/** SHARPpy ESP: only where mixed-layer CAPE reaches this and the 0-3 km lapse rate passes 7 °C/km. */
const ESP_MIN_MLCAPE = 250;
const ESP_LAPSE = 7;
const ESP_CAPE_SCALE = 50;
/** SHARPpy WNDG terms. */
const WNDG = { cape: 2000, lapse: 9, lapseFloor: 7, wind: 15, cin: 50, cinScale: 40, windLowM: 1000, windHighM: 3500 } as const;
/** SHARPpy DCP terms (shear and mean wind in knots). */
const DCP = { dcape: 980, cape: 2000, shear: 20, wind: 16 } as const;
const CLOUD_BOTTOM_HPA = 850;
const CLOUD_TOP_HPA = 300;
const LLJ_TOP_M = 1500;
const BRN_LOW_M = 500;
const SR46 = { low: 4000, high: 6000 } as const;
const SIX_KM = 6000;
const EIGHT_KM = 8000;

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value);
const sub = (a: Vec2, b: Vec2): Vec2 => ({ u: a.u - b.u, v: a.v - b.v });
const add = (a: Vec2, b: Vec2): Vec2 => ({ u: a.u + b.u, v: a.v + b.v });
const length = (a: Vec2): number => Math.hypot(a.u, a.v);

function sampled(col: Column, pBot: number, pTop: number, value: (p: number) => number): number | null {
    let sum = 0;
    let count = 0;
    for (let p = pBot; p >= pTop; p -= SAMPLE_STEP_HPA) {
        const x = value(p);
        if (Number.isFinite(x)) { sum += x; count++; }
    }
    return count > 0 ? sum / count : null;
}

const rhAt = (col: Column) => (p: number): number => {
    const t = fieldAt(col, 't', p);
    const td = fieldAt(col, 'td', p);
    return 100 * saturationVapourPressure(td) / saturationVapourPressure(t);
};
const mixingAt = (col: Column) => (p: number): number => {
    const e = saturationVapourPressure(fieldAt(col, 'td', p));
    return 1000 * 0.622 * e / (p - e);
};

function meanAgl(col: Column, lowM: number, highM: number): Vec2 | null {
    const bottom = lowM <= 0 ? col.surface.p : pressureAtAgl(col, lowM);
    const top = pressureAtAgl(col, highM);
    return Number.isFinite(bottom) && Number.isFinite(top) ? meanWind(col, bottom, top, true) : null;
}

function windAtAgl(col: Column, zM: number): Vec2 | null {
    const p = zM <= 0 ? col.surface.p : pressureAtAgl(col, zM);
    if (!Number.isFinite(p)) return null;
    const u = fieldAt(col, 'u', p);
    const v = fieldAt(col, 'v', p);
    return Number.isFinite(u) && Number.isFinite(v) ? { u, v } : null;
}

interface KinematicLayer {
    label: string;
    srh: number | null;
    /** Bulk shear across the layer, m/s. */
    shear: number | null;
    mean: Vec2 | null;
    /** Storm-relative speed of the layer mean wind, m/s. */
    srw: number | null;
}

interface PlateExtras {
    sfcRh: number | null;
    lowRh: number | null;
    midRh: number | null;
    meanMixing: number | null;
    cape03Ml: number | null;
    ncape: number | null;
    tei: number | null;
    esp: number | null;
    wndg: number | null;
    maxLapse: number | null;
    layers: KinematicLayer[];
    corfidiDown: Vec2 | null;
    corfidiUp: Vec2 | null;
    brnShear: number | null;
    sr46: number | null;
    dcp: number | null;
    scpLeft: number | null;
}

export function plateExtras(col: Column, analysis: SoundingAnalysis): PlateExtras {
    const sfcP = col.surface.p;
    const { parcels, kinematics: k, thermo, layers } = analysis;
    const storm = k.stormMotion;
    const ml = parcels.ml;
    const mu = parcels.mu;

    const ncape = finite(mu.cape) && finite(mu.elZagl) && finite(mu.lfcZagl) && mu.elZagl > mu.lfcZagl ? mu.cape / (mu.elZagl - mu.lfcZagl) : null;
    const theta = thetaEProfile(col).filter((t) => t.pHpa >= sfcP - TEI_DEPTH_HPA).map((t) => t.thetaEK);
    const tei = theta.length > 1 ? Math.max(...theta) - Math.min(...theta) : null;

    const esp = !finite(ml.cape) || !finite(ml.cape03) || !finite(thermo.lr03) ? null
        : ml.cape < ESP_MIN_MLCAPE || thermo.lr03 < ESP_LAPSE ? 0 : Math.max(0, (ml.cape03 / ESP_CAPE_SCALE) * (thermo.lr03 - ESP_LAPSE));

    const wndgWind = meanAgl(col, WNDG.windLowM, WNDG.windHighM);
    const wndg = !finite(ml.cape) || !finite(thermo.lr03) || !wndgWind ? null
        : thermo.lr03 < WNDG.lapseFloor ? 0
            : Math.max(0, (ml.cape / WNDG.cape) * (thermo.lr03 / WNDG.lapse) * (length(wndgWind) / WNDG.wind) * ((WNDG.cin + Math.max(-WNDG.cin, ml.cin ?? 0)) / WNDG.cinScale));

    let maxLapse: number | null = null;
    for (let z = MAX_LAPSE_FROM_M; z + MAX_LAPSE_DEPTH_M <= MAX_LAPSE_TO_M; z += MAX_LAPSE_STEP_M) {
        const lr = lapseRateHeight(col, z, z + MAX_LAPSE_DEPTH_M);
        if (finite(lr) && (maxLapse === null || lr > maxLapse)) maxLapse = lr;
    }

    const srw = (mean: Vec2 | null): number | null => (mean && storm ? length(sub(mean, storm)) : null);
    const shearBetween = (lowM: number, highM: number): number | null => {
        const a = windAtAgl(col, lowM);
        const b = windAtAgl(col, highM);
        return a && b ? length(sub(b, a)) : null;
    };
    const layer = (label: string, lowM: number | null, highM: number | null, srh: number | null, shear: number | null): KinematicLayer => {
        const mean = finite(lowM) && finite(highM) && highM > lowM ? meanAgl(col, lowM, highM) : null;
        return { label, srh, shear, mean, srw: srw(mean) };
    };
    const effBase = layers.effInflow ? heightAglAt(col, layers.effInflow.baseP) : null;
    const effTop = layers.effInflow ? heightAglAt(col, layers.effInflow.topP) : null;
    const halfStorm = finite(effBase) && finite(mu.elZagl) ? effBase + (mu.elZagl - effBase) / 2 : null;
    const layerRows: KinematicLayer[] = [
        layer('0–1 km', 0, 1000, k.srh01, k.shear01),
        layer('0–3 km', 0, 3000, k.srh03, k.shear03),
        layer('Effective inflow', effBase, effTop, k.esrh, finite(effBase) && finite(effTop) ? shearBetween(effBase, effTop) : null),
        layer('0–6 km', 0, SIX_KM, null, k.shear06),
        layer('0–8 km', 0, EIGHT_KM, null, bulkShear(col, EIGHT_KM)),
        layer('LCL to EL (cloud)', mu.lclZagl, mu.elZagl, null, finite(mu.lclZagl) && finite(mu.elZagl) ? shearBetween(mu.lclZagl, mu.elZagl) : null),
        layer('Lower half of storm', effBase, halfStorm, null, k.ebwd),
    ];

    const cloud = meanWind(col, Math.min(sfcP, CLOUD_BOTTOM_HPA), CLOUD_TOP_HPA, true);
    const llj = meanAgl(col, 0, LLJ_TOP_M);
    const corfidiUp = cloud && llj ? sub(cloud, llj) : null;
    const corfidiDown = cloud && corfidiUp ? add(cloud, corfidiUp) : null;

    const mean06 = meanAgl(col, 0, SIX_KM);
    const low = meanAgl(col, 0, BRN_LOW_M);
    const brnShear = mean06 && low ? 0.5 * length(sub(mean06, low)) ** 2 : null;
    const sr46 = srw(meanAgl(col, SR46.low, SR46.high));

    const dcp = !finite(thermo.dcape) || !finite(mu.cape) || !finite(k.shear06) || !mean06 ? null
        : (thermo.dcape / DCP.dcape) * (mu.cape / DCP.cape) * ((k.shear06 * KNOTS_PER_MS) / DCP.shear) * ((length(mean06) * KNOTS_PER_MS) / DCP.wind);

    const leftSrh = k.bunkersLeft && finite(effBase) && finite(effTop) ? helicity(col, effBase, effTop, k.bunkersLeft) : null;
    const scpLeft = finite(leftSrh) ? scp(mu.cape, leftSrh, k.ebwd) : null;

    return {
        sfcRh: rhAt(col)(sfcP),
        lowRh: sampled(col, sfcP, sfcP - LOW_RH_DEPTH_HPA, rhAt(col)),
        midRh: sampled(col, sfcP - LOW_RH_DEPTH_HPA, sfcP - MID_RH_TOP_HPA, rhAt(col)),
        meanMixing: sampled(col, sfcP, sfcP - MEAN_MIXING_DEPTH_HPA, mixingAt(col)),
        cape03Ml: ml.cape03,
        ncape, tei, esp, wndg, maxLapse,
        layers: layerRows,
        corfidiDown, corfidiUp, brnShear, sr46, dcp, scpLeft,
    };
}
