'use client';

import { Settings } from 'lucide-react';
import { useIsNativeApp } from '@/hooks/useIsNativeApp';
import { openNativeSettings } from '@/utils/nativeApp';
import styles from './dashboard.module.css';

/** Sidebar subsection for controls that only exist inside the EdgeWARN Android app. Renders nothing in a browser. */
export function SidebarAppSection({ onClose }: { onClose: () => void }) {
  const inApp = useIsNativeApp();
  if (!inApp) return null;

  return (
    <section className={styles.sidebarApp} aria-labelledby="sidebar-app-heading">
      <h2 id="sidebar-app-heading" className={styles.sidebarAppTitle}>App</h2>
      <button
        type="button"
        className={styles.sidebarItem}
        onClick={() => {
          openNativeSettings();
          onClose();
        }}
      >
        <Settings size={18} aria-hidden="true" />
        <span>Settings</span>
      </button>
    </section>
  );
}
