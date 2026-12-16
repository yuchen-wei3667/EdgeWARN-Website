/**
 * The split view's layer choices: their names, what the main map shows now, and how a choice turns
 * into the main map's layer state. Pure, so Node tests can run it.
 */

/** One main raster layer: an MRMS or GOES product, or a model field of the current dataset. */
export type SplitLayerChoice = { kind: 'mrms' | 'goes' | 'model'; id: string };

/** What leads the main map: a raster choice, a NEXRAD station product (radar mode), or nothing. */
export type MainLayer = SplitLayerChoice | { kind: 'nexrad'; id: string } | null;

/** The parts of a layer-picker family the strip names read. */
interface FamilyInput {
    source: string;
    products: ReadonlyArray<{ id: string; label: string }>;
}

export const sameChoice = (a: SplitLayerChoice | null | undefined, b: SplitLayerChoice | null | undefined): boolean =>
    !!a && !!b && a.kind === b.kind && a.id === b.id;

const choiceKey = (choice: SplitLayerChoice): string => `${choice.kind}:${choice.id}`;

/** The name each layer has in the Map layers and Models windows, by `kind:id`, for the strips. */
export function splitLayerNames(families: readonly FamilyInput[], modelFields: ReadonlyArray<{ id: string; label: string }>): Map<string, string> {
    const names = new Map<string, string>();
    for (const family of families) {
        if (family.source !== 'mrms' && family.source !== 'goes') continue;
        for (const product of family.products) names.set(choiceKey({ kind: family.source, id: product.id }), product.label);
    }
    for (const field of modelFields) names.set(choiceKey({ kind: 'model', id: field.id }), field.label);
    return names;
}

interface MainRasterInput {
    activeModelField: string | null;
    activeGoesProductId: string | null;
    activeLayers: Readonly<Record<string, { visible: boolean }>>;
    isMrmsProduct: (id: string) => boolean;
}

/** Every raster the main map draws, top first: the model field over GOES over MRMS. */
export function mainRasters({ activeModelField, activeGoesProductId, activeLayers, isMrmsProduct }: MainRasterInput): SplitLayerChoice[] {
    const list: SplitLayerChoice[] = [];
    if (activeModelField) list.push({ kind: 'model', id: activeModelField });
    if (activeGoesProductId) list.push({ kind: 'goes', id: activeGoesProductId });
    for (const [id, state] of Object.entries(activeLayers)) if (state.visible && isMrmsProduct(id)) list.push({ kind: 'mrms', id });
    return list;
}

/** What the left strip names: the station product in radar mode, else the top raster. */
export function mainLayer(rasters: readonly SplitLayerChoice[], nexradProduct: string | null): MainLayer {
    if (nexradProduct) return { kind: 'nexrad', id: nexradProduct };
    return rasters[0] ?? null;
}

export interface MainSetters {
    /** Show this MRMS product alone (null hides MRMS). */
    mrms: (id: string | null) => void;
    goes: (id: string | null) => void;
    model: (id: string | null) => void;
}

/** Make `choice` the main map's one raster: the other raster kinds are switched off. */
export function applyMainChoice(choice: SplitLayerChoice, set: MainSetters): void {
    set.mrms(choice.kind === 'mrms' ? choice.id : null);
    set.goes(choice.kind === 'goes' ? choice.id : null);
    set.model(choice.kind === 'model' ? choice.id : null);
}

/** A value for the cursor readout: fewer decimals as the number grows ("61.5 dBZ", "0.012 s-1"). */
export function formatReading(value: number, units: string): string {
    const size = Math.abs(value);
    const digits = Number.isInteger(value) || size >= 100 ? 0 : size >= 10 ? 1 : size >= 0.1 ? 2 : 3;
    return `${value.toFixed(digits)}${units ? ` ${units}` : ''}`;
}

interface GradientInput {
    range: readonly [number, number];
    thresholds: ReadonlyArray<{ value: number; rgb: readonly [number, number, number] }>;
    uniformBlocks?: boolean;
}

/** A colormap as a left-to-right CSS gradient, for the strip's compact scale. */
export function colormapGradient({ range, thresholds, uniformBlocks }: GradientInput): string {
    if (thresholds.length === 0) return 'none';
    const [lo, hi] = range;
    const span = hi - lo || 1;
    const stops = thresholds.map((t, i) => {
        const at = uniformBlocks
            ? i / Math.max(1, thresholds.length - 1)
            : Math.min(1, Math.max(0, (t.value - lo) / span));
        return `rgb(${t.rgb.join(' ')}) ${(at * 100).toFixed(1)}%`;
    });
    return `linear-gradient(90deg, ${stops.join(', ')})`;
}

/** The first preferred layer the main map is not drawing, for a split that opens empty. */
export function defaultRightChoice(rasters: readonly SplitLayerChoice[], preferred: readonly SplitLayerChoice[]): SplitLayerChoice | null {
    return preferred.find((choice) => !rasters.some((raster) => sameChoice(raster, choice))) ?? null;
}
