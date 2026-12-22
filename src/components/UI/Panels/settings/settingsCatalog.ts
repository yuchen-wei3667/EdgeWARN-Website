import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import type { AppSettings } from '@/hooks/useSettings';
import type { Page, SearchEntry, Section } from './settingsModel';
import type { PageEnv } from './SettingsRows';

/** What the summary lines read. */
export interface SummaryContext<E extends PageEnv> {
    settings: AppSettings;
    env: E;
    /** Imported colour tables. */
    customTables: number;
    /** Null until the cache row has measured it. */
    cacheMb: number | null;
}

/** One page's settings: `mapCatalog.tsx` for the map, `ModelViewer/settings/modelsCatalog.ts` for /models. */
export interface SettingsCatalog<E extends PageEnv> {
    sections: readonly Section[];
    /** Pages a level under a section, by id. */
    pages: Readonly<Record<string, Page>>;
    /** Every searchable row (`searchIndex`). */
    index: readonly SearchEntry[];
    icons: Readonly<Record<string, LucideIcon>>;
    /** The line under a section's name. */
    summary: (sectionId: string, ctx: SummaryContext<E>) => string;
    /** The line under a page's link. */
    pageSummary?: (pageId: string, ctx: SummaryContext<E>) => string;
    /** Drawn above a section's rows. */
    intro?: (sectionId: string, settings: AppSettings) => ReactNode;
    /** The advice when a search finds nothing. */
    searchHint: string;
}
