import { Camera, Database, Layers, MapPin, Ruler, Wind } from 'lucide-react';
import type { SettingsCatalog } from '../../UI/Panels/settings/settingsCatalog';
import type { PageEnv } from '../../UI/Panels/settings/SettingsRows';
import { MODELS_INDEX, MODELS_SECTIONS, modelsSummary, type ModelsSectionId } from './modelsSettings';

/** The /models page's settings. */
export const MODELS_CATALOG: SettingsCatalog<PageEnv> = {
    sections: MODELS_SECTIONS,
    pages: {},
    index: MODELS_INDEX,
    icons: { map: Layers, lines: Wind, points: MapPin, export: Camera, units: Ruler, storage: Database } satisfies Record<ModelsSectionId, typeof Layers>,
    summary: (id, { settings, cacheMb }) => modelsSummary(id as ModelsSectionId, settings, cacheMb),
    searchHint: 'Try a unit, a line or a file type.',
};
