'use client';

import { AlertTriangle, RotateCw } from 'lucide-react';
import styles from './mobileMap.module.css';

export interface StatusMessage {
    text: string;
    /** Shows the spinner (something is loading). */
    busy?: boolean;
    /** An error reads in rose with an icon, so colour is not the only signal. */
    tone?: 'info' | 'error';
    action?: { label: string; onClick: () => void };
}

/** One line in the status slot: a loading state, an error with its fix, or a short tool instruction. */
export function MapStatusLine({ message }: { message: StatusMessage | null }) {
    const error = message?.tone === 'error';
    return (
        <div role="status">
            {message && (
                <div className={`${styles.status} ${error ? styles.statusError : ''}`}>
                    {message.busy && <span className={styles.spinner} aria-hidden="true" />}
                    {error && <AlertTriangle aria-hidden="true" />}
                    <span className={styles.statusText}>{message.text}</span>
                    {message.action && (
                        <button type="button" className={`${styles.statusAction} ${styles.press}`} onClick={message.action.onClick}>
                            <RotateCw aria-hidden="true" />
                            {message.action.label}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
