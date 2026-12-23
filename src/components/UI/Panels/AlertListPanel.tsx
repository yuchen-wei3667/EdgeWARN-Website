'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronRight, ChevronDown } from 'lucide-react';
import type { NWSAlertFeature } from '@/types';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import { Virtuoso } from 'react-virtuoso';
import { nwsAlertsFailureText } from '@/utils/alerts/nws-snapshots';
import { getAlertGeometry } from '@/utils/alerts/nws-alert-store';
import { getFeatureAlertCacheKey, normalizeAlertGeometry } from '@edgewarn/web-utils/alerts';
import { compareAlertPriority } from '@edgewarn/web-utils/alerts';
import { filterNwsAlerts } from '@edgewarn/web-utils/alerts';
import { formatAlertCoverage } from '@edgewarn/web-utils/geo';
import styles from './AlertListPanel.module.css';

interface AlertListPanelProps {
    alerts: NWSAlertFeature[];
    onAlertClick: (alert: NWSAlertFeature) => void;
    onAlertHover: (alertId: string | null) => void;
    selectedAlertId?: string | null;
    isLoading?: boolean;
    /** The newest load failed, so an empty list does not mean there are no alerts. */
    loadFailed?: boolean;
    selectedSeverity: string;
    onSeverityChange: (severity: string) => void;
    selectedEventType: string;
    onEventTypeChange: (eventType: string) => void;
    /** Drops the heading when a floating window's title bar already names the panel. */
    bare?: boolean;
    /** Phones: severity becomes a scrolling chip row and the event type one short select, so the list gets the room. */
    compact?: boolean;
}

function expirationLabel(expires: string, now: number | null) {
    const timestamp = Date.parse(expires);
    if (!Number.isFinite(timestamp)) return 'Expiration unavailable';
    if (now === null) return 'Expiration pending';
    const minutes = Math.ceil((timestamp - now) / 60000);
    if (minutes <= 0) return 'Expired';
    if (minutes < 60) return `Expires in ${minutes} min`;
    if (minutes < 1440) return `Expires in ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
    return `Expires in ${Math.floor(minutes / 1440)}d ${Math.floor(minutes % 1440 / 60)}h`;
}

function AlertListPanel({ alerts, onAlertClick, onAlertHover, selectedAlertId, isLoading, loadFailed = false, selectedSeverity, onSeverityChange, selectedEventType, onEventTypeChange, bare = false, compact = false }: AlertListPanelProps) {
    const [now, setNow] = useState<number | null>(null);
    useEffect(() => {
        const update = () => setNow(Date.now());
        update();
        const timer = window.setInterval(update, 30000);
        return () => window.clearInterval(timer);
    }, []);
    useEffect(() => () => onAlertHover(null), [onAlertHover]);
    const severities = ['All', 'Extreme', 'Severe', 'Moderate', 'Minor'];
    const alertTypes = useMemo(() => {
        const types = new Set<string>();
        alerts.forEach(a => {
            if (a.properties.event) {
                types.add(a.properties.event);
            }
        });
        return ['All', ...Array.from(types).sort()];
    }, [alerts]);

    const filteredAlerts = useMemo(() => {
        return filterNwsAlerts(alerts, selectedSeverity, selectedEventType);
    }, [alerts, selectedSeverity, selectedEventType]);

    // Priority order: event rank, then severity, then warnings before
    // watches. Without this the rows render in backend snapshot order.
    const sortedAlerts = useMemo(() => {
        return [...filteredAlerts].sort(compareAlertPriority);
    }, [filteredAlerts]);

    const hasFilters = selectedSeverity !== 'All' || selectedEventType !== 'All';
    const unavailable = loadFailed && alerts.length === 0;
    const initialLoading = Boolean(isLoading && !unavailable && alerts.length === 0);
    const clearFilters = () => { onSeverityChange('All'); onEventTypeChange('All'); };

    return (
        <section className={styles.panel} aria-label="Active Alerts">
            {!bare && <header className={styles.header}>
                <div className={styles.heading}>
                    <AlertTriangle size={16} aria-hidden="true" />
                    <h2>Active Alerts</h2>
                    <span className={styles.count} aria-label={unavailable ? 'Alerts unavailable' : `${alerts.length} total active alerts`}>{initialLoading || unavailable ? '—' : alerts.length}</span>
                </div>
                <p>Official weather warnings and advisories</p>
            </header>}
            {compact ? (
                <div className={styles.filters} data-compact="true">
                    <div className={styles.compactLine}>
                        <span className={styles.selectWrap}>
                            <select aria-label="Event type" value={selectedEventType} onChange={e => onEventTypeChange(e.target.value)} disabled={initialLoading} data-active={selectedEventType !== 'All'}>
                                {alertTypes.map(type => <option key={type} value={type}>{type === 'All' ? 'All events' : type}</option>)}
                            </select>
                            <ChevronDown size={14} aria-hidden="true" />
                        </span>
                        <span className={styles.selectWrap}>
                            <select aria-label="Severity" value={selectedSeverity} onChange={e => onSeverityChange(e.target.value)} disabled={initialLoading} data-active={selectedSeverity !== 'All'}>
                                {severities.map(severity => <option key={severity} value={severity}>{severity === 'All' ? 'All severities' : severity}</option>)}
                            </select>
                            <ChevronDown size={14} aria-hidden="true" />
                        </span>
                    </div>
                    {hasFilters && (
                        <div className={styles.results}>
                            <span role="status">{sortedAlerts.length} matching</span>
                            <button type="button" onClick={clearFilters}>Clear filters</button>
                        </div>
                    )}
                </div>
            ) : <div className={styles.filters}>
                <label className={styles.field}>
                    <span>Event type</span>
                    <span className={styles.selectWrap}>
                        <select value={selectedEventType} onChange={e => onEventTypeChange(e.target.value)} disabled={initialLoading} data-active={selectedEventType !== 'All'}>
                            {alertTypes.map(type => <option key={type} value={type}>{type === 'All' ? 'All event types' : type}</option>)}
                        </select>
                        <ChevronDown size={14} aria-hidden="true" />
                    </span>
                </label>
                <label className={styles.field}>
                    <span>Severity</span>
                    <span className={styles.selectWrap}>
                        <select value={selectedSeverity} onChange={e => onSeverityChange(e.target.value)} disabled={initialLoading} data-active={selectedSeverity !== 'All'}>
                            {severities.map(severity => <option key={severity} value={severity}>{severity === 'All' ? 'All severities' : severity}</option>)}
                        </select>
                        <ChevronDown size={14} aria-hidden="true" />
                    </span>
                </label>
                <div className={styles.results}>
                    <span role="status">{unavailable ? 'Not loaded' : isLoading ? 'Updating alerts…' : `${sortedAlerts.length} ${hasFilters ? 'matching' : 'active'} alerts`}</span>
                    {hasFilters && <button type="button" onClick={clearFilters}>Clear filters</button>}
                </div>
            </div>}
            <div className={styles.list} aria-busy={isLoading} data-tour="alerts-list">
                {initialLoading ? (
                    <div className={styles.empty} role="status">Loading active alerts…</div>
                ) : unavailable ? (
                    <div className={styles.empty}>
                        <strong>Alerts unavailable</strong>
                        <p>{nwsAlertsFailureText(0)}</p>
                    </div>
                ) : sortedAlerts.length === 0 ? (
                    <div className={styles.empty}>
                        <strong>{hasFilters ? 'No matching alerts' : 'No active alerts'}</strong>
                        <p>{hasFilters ? 'Try another event type or severity.' : 'Weather alerts will appear here when available.'}</p>
                    </div>
                ) : (
                    <Virtuoso
                        data={sortedAlerts}
                        style={{ height: '100%' }}
                        computeItemKey={(_index, alert) => getFeatureAlertCacheKey(alert)}
                        itemContent={(_index, alert) => {
                            const props = alert.properties;
                            const key = getFeatureAlertCacheKey(alert);
                            const selected = selectedAlertId === key;
                            const expires = Date.parse(props.expires);
                            // Snapshot list records carry no areaDesc (only the
                            // detail endpoint does), so fall back to the
                            // computed polygon coverage before giving up.
                            // Note: emitted features have geometry stripped
                            // (see upsertAlertMetadata); the live geometry
                            // lives in the shared alert store instead.
                            const geometry = normalizeAlertGeometry(alert)
                                ?? getAlertGeometry(key)?.geometry
                                ?? null;
                            const coverage = props.areaDesc
                                || formatAlertCoverage(geometry)
                                || 'Area unavailable';
                            return (
                                <button
                                    type="button"
                                    className={styles.row}
                                    aria-pressed={selected}
                                    onClick={() => onAlertClick(alert)}
                                    onMouseEnter={() => onAlertHover(key)}
                                    onMouseLeave={() => onAlertHover(null)}
                                    onFocus={() => onAlertHover(key)}
                                    onBlur={() => onAlertHover(null)}
                                >
                                    <span className={styles.marker} style={{ backgroundColor: getEventColors(props.event, props.severity).border }} aria-hidden="true" />
                                    <span className={styles.rowBody}>
                                        <span className={styles.title} title={props.event}>{props.event}</span>
                                        <span className={styles.location} title={coverage}>{coverage}</span>
                                        <span className={styles.meta}>
                                            <span className={styles.severity}>{props.severity || 'Unknown'}</span>
                                            <time dateTime={Number.isFinite(expires) ? props.expires : undefined} title={Number.isFinite(expires) ? new Date(expires).toLocaleString() : undefined}>{expirationLabel(props.expires, now)}</time>
                                        </span>
                                    </span>
                                    <ChevronRight size={14} className={styles.chevron} aria-hidden="true" />
                                </button>
                            );
                        }}
                    />
                )}
            </div>
        </section>
    );
}

export default memo(AlertListPanel);
