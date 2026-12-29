'use client';

import type { LayerStateManager, SpcConfig } from '@/types/layers';
import { GoesSectorControl } from '@/components/Map/ui/GoesSectorControl';
import { GoesLoadStatus } from '@/components/Map/ui/GoesLoadStatus';
import { isGoesCompositeId } from '@edgewarn/web-utils/goes';
import { getMrmsProduct } from '@edgewarn/web-utils/mrms';
import { acceptsColorTable } from '@/components/Map/hooks/useColorTables';
import { getNexradProductLabel, nexradColorProduct } from '@/components/Map/layers/nexrad/nexradProducts';
import { ColorTableControl } from './ColorTableControl';
import { RiverStageKey } from './RiverStageKey';
import styles from './layerPicker.module.css';

interface OptionChipsProps<T extends string> {
    label: string;
    options: ReadonlyArray<{ key: T; label: string }>;
    isOn: (key: T) => boolean;
    onToggle: (key: T) => void;
}

/** Small on/off chips under an active layer (SPC risk types, snow thresholds). */
function OptionChips<T extends string>({ label, options, isOn, onToggle }: OptionChipsProps<T>) {
    return (
        <div className={styles.options} role="group" aria-label={label}>
            {options.map((option) => (
                <button key={option.key} type="button" className={styles.option} aria-pressed={isOn(option.key)} onClick={() => onToggle(option.key)}>
                    {option.label}
                </button>
            ))}
        </div>
    );
}

const SPC_TYPES: Array<{ key: keyof SpcConfig; label: string }> = [
    { key: 'categorical', label: 'Categorical' },
    { key: 'tornado', label: 'Tornado' },
    { key: 'hail', label: 'Hail' },
    { key: 'wind', label: 'Wind' },
];

const SNOW_THRESHOLDS = [
    { key: '04', label: '>4"' },
    { key: '08', label: '>8"' },
    { key: '12', label: '>12"' },
] as const;

/** Extra controls for a family row while one of its products is showing. */
export function FamilyExtras({ source, activeId, layerState }: { source: string; activeId: string; layerState: LayerStateManager }) {
    if (source === 'spc') {
        // Only days 1 and 2 have the per-hazard outlooks.
        const hazardDay = layerState.activeSpcDay === 1 || layerState.activeSpcDay === 2;
        return (
            <OptionChips
                label="Outlook types"
                options={hazardDay ? SPC_TYPES : SPC_TYPES.filter((type) => type.key === 'categorical')}
                isOn={(key) => layerState.spcConfig[key]}
                onToggle={(key) => layerState.setSpcConfig({ ...layerState.spcConfig, [key]: !layerState.spcConfig[key] })}
            />
        );
    }
    if (source === 'snow') {
        const day = Number(activeId.slice(-1)) as 1 | 2 | 3;
        const state = layerState.snowProbState[`day${day}`];
        return <OptionChips label="Snowfall thresholds" options={SNOW_THRESHOLDS} isOn={(key) => state[key]} onToggle={(key) => layerState.toggleSnowProb(day, key)} />;
    }
    if (source === 'mrms' && acceptsColorTable('mrms', activeId)) {
        return <ColorTableControl source="mrms" product={activeId} label={getMrmsProduct(activeId)?.label ?? activeId} />;
    }
    if (source === 'goes') {
        return (
            <>
                <GoesSectorControl
                    satellite={layerState.goesSatellite}
                    sector={layerState.goesSector}
                    onSatelliteChange={layerState.setGoesSatellite}
                    onSectorChange={layerState.setGoesSector}
                />
                <GoesLoadStatus productId={activeId} composite={isGoesCompositeId(activeId)} />
            </>
        );
    }
    return null;
}

/** Extra controls for a single row while it is on. */
export function ToggleExtras({ id, layerState }: { id: string; layerState: LayerStateManager }) {
    if (id === 'nexrad_station_radar' || id === 'tdwr_station_radar') {
        // Both networks draw a product with one colour table.
        const product = nexradColorProduct(layerState.nexradProduct);
        return <ColorTableControl source="nexrad" product={product} label={getNexradProductLabel(product)} withRange />;
    }
    if (id === 'river_stages') return <RiverStageKey />;
    return null;
}

/** Single layers that show extra controls while on. */
export const TOGGLE_EXTRAS: ReadonlySet<string> = new Set(['nexrad_station_radar', 'tdwr_station_radar', 'river_stages']);
