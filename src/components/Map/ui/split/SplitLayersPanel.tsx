'use client';

import { useMemo, useState } from 'react';
import type { Colormap, LayerState } from '@/types';
import type { LayerStateManager } from '@/types/layers';
import type { WindSpeedUnit } from '@edgewarn/web-utils/met';
import LayerPicker from '@/components/UI/Panels/layerPicker/LayerPicker';
import type { FamilyMemory } from '@/components/UI/Panels/layerPicker/useFamilyMemory';
import { isMrmsProduct } from '../../layers/mrms/mrmsSource';
import { ModelsPanel, type ModelsPanelProps } from '../models/ModelsWindow';
import { LIVE_ONLY_REASON } from '../../archive/liveOnly';
import { radarOpacityDefault } from '@/hooks/useSettings';
import type { SplitLayerChoice } from './splitLayers';
import styles from './SplitView.module.css';

/** The search box id for this window; the Map layers window keeps the one `/` focuses. */
const SEARCH_ID = 'ew-split-layer-search';
const TAKEN_REASON = 'on the left map';

interface SplitLayersPanelProps {
    /** The main map's layer state: the right map borrows its dataset, run, GOES sector and opacities. */
    layerState: LayerStateManager;
    products: string[];
    /** The main map's layers, for the opacity each MRMS product has. */
    activeLayers: Record<string, LayerState>;
    onOpacityChange: (product: string, opacity: number) => void;
    right: SplitLayerChoice | null;
    setRight: (choice: SplitLayerChoice | null) => void;
    /** Every raster the main map draws; the right map may not pick these. */
    taken: readonly SplitLayerChoice[];
    memory: FamilyMemory;
    models: Pick<ModelsPanelProps, 'runs' | 'frame' | 'status'>;
    colormaps: Colormap[];
    tempUnit: 'C' | 'F';
    windSpeedUnit: WindSpeedUnit;
    /** Model fields are live only, so archive mode leaves the rasters tab. */
    archive?: boolean;
}

/**
 * The Right map layers window: the Map layers picker's MRMS and GOES rows and the Models window's
 * fields, both bound to the right map instead of the main one.
 */
export function SplitLayersPanel({
    layerState, products, activeLayers, onOpacityChange, right, setRight, taken, memory, models, colormaps, tempUnit, windSpeedUnit, archive = false,
}: SplitLayersPanelProps) {
    const [tab, setTab] = useState<'rasters' | 'models'>(() => (!archive && right?.kind === 'model' ? 'models' : 'rasters'));
    const shownTab = archive ? 'rasters' : tab;
    const rightMrms = right?.kind === 'mrms' ? right.id : null;
    const rightGoes = right?.kind === 'goes' ? right.id : null;
    const rightModel = right?.kind === 'model' ? right.id : null;

    // The pickers read and change layer state; give them the right map's instead of the main map's.
    const rightLayerState = useMemo<LayerStateManager>(() => ({
        ...layerState,
        // MRMS stays available on the right while a NEXRAD station is open on the left.
        radarSource: 'mrms',
        activeGoesProductId: rightGoes,
        setActiveGoesProductId: (id: string | null) => setRight(id ? { kind: 'goes', id } : null),
        activeModelField: rightModel,
        setActiveModelField: (id: string | null) => setRight(id ? { kind: 'model', id } : null),
    }), [layerState, rightGoes, rightModel, setRight]);
    const rightActiveLayers = useMemo<Record<string, LayerState>>(() => {
        const next = Object.fromEntries(Object.entries(activeLayers)
            .filter(([id]) => isMrmsProduct(id))
            .map(([id, state]) => [id, { ...state, visible: id === rightMrms }]));
        if (rightMrms && !next[rightMrms]) next[rightMrms] = { visible: true, opacity: radarOpacityDefault() };
        return next;
    }, [activeLayers, rightMrms]);
    const toggleMrms = (id: string) => setRight(id === rightMrms ? null : { kind: 'mrms', id });

    const unavailable = useMemo(
        () => ({ ids: new Set(taken.filter((choice) => choice.kind !== 'model').map((choice) => choice.id)), reason: TAKEN_REASON }),
        [taken],
    );
    const takenField = taken.find((choice) => choice.kind === 'model')?.id ?? null;

    return (
        <div className={styles.panel}>
            <div className={styles.tabs} role="tablist" aria-label="Right map layer type">
                <button type="button" role="tab" className={styles.tab} aria-selected={shownTab === 'rasters'} onClick={() => setTab('rasters')}>
                    Radar and satellite
                </button>
                <button type="button" role="tab" className={styles.tab} aria-selected={shownTab === 'models'} disabled={archive} title={archive ? LIVE_ONLY_REASON : undefined} onClick={() => setTab('models')}>
                    Models
                </button>
            </div>
            <div className={styles.panelBody} role="tabpanel">
                {shownTab === 'rasters' ? (
                    <LayerPicker
                        scope="raster"
                        searchId={SEARCH_ID}
                        layerState={rightLayerState}
                        products={products}
                        activeLayers={rightActiveLayers}
                        onLayerToggle={toggleMrms}
                        onOpacityChange={onOpacityChange}
                        memory={memory}
                        unavailable={unavailable}
                        archive={archive}
                    />
                ) : (
                    <ModelsPanel
                        fieldsOnly
                        unavailableFieldId={takenField}
                        layerState={rightLayerState}
                        runs={models.runs}
                        frame={models.frame}
                        status={models.status}
                        colormaps={colormaps}
                        tempUnit={tempUnit}
                        windSpeedUnit={windSpeedUnit}
                    />
                )}
            </div>
        </div>
    );
}
