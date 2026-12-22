'use client';

import { X } from 'lucide-react';
import { SettingsDialog } from '../../UI/Panels/settings/SettingsDialog';
import type { PageEnv } from '../../UI/Panels/settings/SettingsRows';
import { useSettingsPanes } from '../../UI/Panels/settings/useSettingsPanes';
import settingsStyles from '../../UI/Panels/settings/settings.module.css';
import styles from '../ModelViewer.module.css';
import { MODELS_CATALOG } from './modelsCatalog';
import { viewQuery } from './startupView';

const ENV: PageEnv = { currentView: () => viewQuery(window.location.search) };

/** Docked beside the rail, where Models and Locations open. No scrim: every map stays in view, so a change shows as it is made. */
function SettingsDock({ onClose }: { onClose: () => void }) {
    const { body, onKeyDown } = useSettingsPanes({ catalog: MODELS_CATALOG, env: ENV, phone: false, slashHint: false, onEscape: onClose });
    return (
        <aside className={`${styles.sidebar} ${styles.dockIn}`} aria-label="Settings" onKeyDown={onKeyDown}>
            <div className={settingsStyles.root} data-dock="true">
                <div className={settingsStyles.window}>
                    <div className={settingsStyles.bar}>
                        <h2 className={settingsStyles.title}>Settings</h2>
                        <button type="button" className={settingsStyles.iconButton} aria-label="Close settings" onClick={onClose}><X aria-hidden="true" /></button>
                    </div>
                    {body}
                </div>
            </div>
        </aside>
    );
}

/** The /models Settings: docked at the rail on a desktop, the map's own Settings sheet on a phone. */
export function ViewerSettings({ open, onClose, phone }: { open: boolean; onClose: () => void; phone: boolean }) {
    if (phone) return <SettingsDialog open={open} onClose={onClose} phone catalog={MODELS_CATALOG} env={ENV} />;
    return open ? <SettingsDock onClose={onClose} /> : null;
}
