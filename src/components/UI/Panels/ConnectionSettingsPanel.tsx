import React, { useState, useEffect } from 'react';
import { Wifi, ChevronDown, ChevronRight, Trash2, RefreshCw, AlertTriangle } from 'lucide-react';
import type { ConnectionStatus } from '@/types';
import { getSavedEndpoints, removeEndpoint, SavedEndpoint } from '@/utils/api/endpoint-cache';
import { CORE_AVAILABILITY_TEXT, CORE_FALLBACK_DETAIL, type CoreAvailability } from '@/utils/api/coreStatus';

interface ConnectionSettingsPanelProps {
    currentApiUrl: string;
    isConnected: boolean;
    connectionStatus: ConnectionStatus;
    /** Why the map runs without EdgeWARN Core (`standalone`), or null. */
    coreAvailability?: CoreAvailability | null;
    degradedReasons: string[];
    onConnect: (apiUrl: string) => void;
    loading: boolean;
    error: string | null;
    /** Drops the heading and outer chrome when a floating window's title bar already names the panel. */
    bare?: boolean;
}

type DisplayState = 'connected' | 'degraded' | 'connecting' | 'disconnected' | 'standalone';

function resolveDisplayState(
    connectionStatus: ConnectionStatus,
    isConnected: boolean,
    loading: boolean,
): DisplayState {
    if (loading || connectionStatus === 'connecting') return 'connecting';
    if (connectionStatus === 'standalone') return 'standalone';
    if (connectionStatus === 'degraded') return 'degraded';
    if (connectionStatus === 'online' || isConnected) return 'connected';
    return 'disconnected';
}

const STATUS_META: Record<DisplayState, { label: string; sub: string; dot: string; text: string }> = {
    connected: {
        label: 'Connected',
        sub: 'EdgeWARN API · Operational',
        dot: 'bg-emerald-500',
        text: 'text-slate-200',
    },
    degraded: {
        label: 'Degraded',
        sub: 'EdgeWARN API · Partial outage',
        dot: 'bg-amber-500',
        text: 'text-slate-200',
    },
    connecting: {
        label: 'Connecting',
        sub: 'EdgeWARN API · Establishing link',
        dot: 'bg-blue-500 animate-pulse',
        text: 'text-slate-200',
    },
    disconnected: {
        label: 'Disconnected',
        sub: 'EdgeWARN API · Unreachable',
        dot: 'bg-slate-500',
        text: 'text-slate-200',
    },
    // The label is the reason (not configured or unreachable), filled in below.
    standalone: {
        label: 'Running without EdgeWARN-Core',
        sub: CORE_FALLBACK_DETAIL,
        dot: 'bg-amber-500',
        text: 'text-slate-200',
    },
};

export default function ConnectionSettingsPanel({
    currentApiUrl,
    isConnected,
    connectionStatus,
    coreAvailability = null,
    degradedReasons,
    onConnect,
    loading,
    error,
    bare = false,
}: ConnectionSettingsPanelProps) {
    const [apiUrl, setApiUrl] = useState(currentApiUrl);
    const [savedEndpoints, setSavedEndpoints] = useState<SavedEndpoint[]>([]);
    const [configExpanded, setConfigExpanded] = useState(false);

    // Load saved endpoints on mount
    useEffect(() => {
        setSavedEndpoints(getSavedEndpoints());
    }, []);

    // Update local state when the connected endpoint changes.
    useEffect(() => {
        setApiUrl(currentApiUrl);
    }, [currentApiUrl]);

    const handleConnectClick = () => {
        onConnect(apiUrl);
        // Refresh saved endpoints after connection attempt
        setTimeout(() => setSavedEndpoints(getSavedEndpoints()), 100);
    };

    const handleSelectSaved = (endpoint: SavedEndpoint) => {
        setApiUrl(endpoint.apiUrl);
        setConfigExpanded(false);
    };

    const handleRemoveSaved = (e: React.MouseEvent, id: string) => {
        e.stopPropagation();
        removeEndpoint(id);
        setSavedEndpoints(getSavedEndpoints());
    };

    const displayState = resolveDisplayState(connectionStatus, isConnected, loading);
    const meta = displayState === 'standalone' && coreAvailability
        ? { ...STATUS_META.standalone, label: CORE_AVAILABILITY_TEXT[coreAvailability] }
        : STATUS_META[displayState];
    // Idle means no connection has been attempted yet — "Idle" is more
    // accurate than "Unreachable", which implies a failed probe.
    const subLabel = displayState === 'disconnected' && connectionStatus === 'idle' && !error
        ? 'EdgeWARN API · Idle'
        : meta.sub;
    const showErrorState = displayState === 'disconnected' && error;
    const dotClass = showErrorState ? 'bg-rose-400' : meta.dot;

    return (
        <div className={bare ? 'h-full flex flex-col text-slate-100 w-full min-h-0' : 'h-full flex flex-col bg-slate-950/95 text-slate-100 w-full backdrop-blur-2xl border-l border-slate-800'}>
            {/* Header */}
            {!bare && <div className="flex-shrink-0 px-5 py-6 border-b border-slate-800 flex items-center gap-3">
                <div className="p-2 bg-blue-500/10 rounded-lg text-blue-400">
                    <Wifi size={20} />
                </div>
                <h2 className="text-lg font-bold tracking-tight">Connection</h2>
            </div>}

            {/* Content */}
            <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar px-2 py-4 space-y-4">
                {/* ── Status ── */}
                <div>
                    <div className="px-4 mb-2">
                        <h3 className="text-[0.75rem] font-medium text-slate-400">Status</h3>
                    </div>
                    <div className="bg-slate-800/30 rounded-xl border border-slate-800/50 overflow-hidden">
                        <div className="flex items-center gap-3 px-4 py-3.5" role="status" aria-live="polite">
                            <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotClass}`} aria-hidden="true" />
                            <div className="min-w-0">
                                <div className={`text-[0.82rem] font-semibold leading-tight ${meta.text}`}>{meta.label}</div>
                                <div className="text-[0.68rem] text-slate-500 leading-snug mt-0.5">{subLabel}</div>
                            </div>
                        </div>

                        {degradedReasons.length > 0 && (
                            <div className="border-t border-slate-800/40 px-4 py-3">
                                <ul className="space-y-1">
                                    {degradedReasons.map(reason => (
                                        <li key={reason} className="text-[0.7rem] text-amber-200/80 leading-snug">{reason}</li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {error && (
                            <div className="border-t border-slate-800/40 px-4 py-3">
                                <div className="flex items-start gap-2.5">
                                    <AlertTriangle size={14} className="text-red-400 flex-shrink-0 mt-0.5" />
                                    <div className="min-w-0">
                                        <div className="text-[10px] font-bold text-red-400 uppercase tracking-wider mb-0.5">Connection failed</div>
                                        <div className="text-[11px] text-red-300/80 font-mono break-words leading-relaxed">{error}</div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* ── Configuration ── */}
                <div>
                    <div className="px-4 mb-2">
                        <h3 className="text-[0.75rem] font-medium text-slate-400">Server</h3>
                    </div>
                    <div className="bg-slate-800/30 rounded-xl border border-slate-800/50 overflow-hidden divide-y divide-slate-800/40">
                        {/* Saved configurations accordion */}
                        {savedEndpoints.length > 0 && (
                            <div>
                                <button
                                    type="button"
                                    onClick={() => setConfigExpanded(!configExpanded)}
                                    aria-expanded={configExpanded}
                                    className="w-full flex items-center justify-between px-4 py-3 bg-slate-800/50 hover:bg-slate-800 transition-colors group"
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-widest group-hover:text-slate-200 transition-colors">
                                            Load Config
                                        </span>
                                        <span className="text-[11px] font-medium text-slate-500">
                                            {savedEndpoints.length} saved
                                        </span>
                                    </div>
                                    {configExpanded
                                        ? <ChevronDown size={14} className="text-slate-500 group-hover:text-slate-300 transition-colors flex-shrink-0" />
                                        : <ChevronRight size={14} className="text-slate-500 group-hover:text-slate-300 transition-colors flex-shrink-0" />}
                                </button>
                                {configExpanded && (
                                    <div className="p-2 space-y-0.5 border-t border-slate-800/40 bg-slate-900/40">
                                        {savedEndpoints.map((endpoint) => (
                                            <div
                                                key={endpoint.id}
                                                onClick={() => handleSelectSaved(endpoint)}
                                                className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl cursor-pointer transition-all duration-200 hover:bg-slate-800/40 border border-transparent group"
                                            >
                                                <div className="flex-1 min-w-0">
                                                    <div className="text-sm font-medium text-slate-400 group-hover:text-slate-300 transition-colors truncate">
                                                        {endpoint.name}
                                                    </div>
                                                    <div className="text-[10px] text-slate-500 font-mono truncate mt-0.5">
                                                        {endpoint.apiUrl}
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={(e) => handleRemoveSaved(e, endpoint.id)}
                                                    className="p-1.5 rounded-lg text-slate-600 hover:text-red-400 hover:bg-red-500/10 transition-all flex-shrink-0"
                                                    title="Remove saved endpoint"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* API endpoint */}
                        <div className="px-4 py-3.5">
                            <label
                                htmlFor="edgewarn-api-endpoint"
                                className="block text-[0.75rem] font-medium text-slate-400 mb-2"
                            >
                                Server address
                            </label>
                            <input
                                id="edgewarn-api-endpoint"
                                type="text"
                                value={apiUrl}
                                onChange={(e) => setApiUrl(e.target.value)}
                                placeholder="/edgewarn-api or https://api.example.com"
                                spellCheck={false}
                                autoComplete="off"
                                className="w-full bg-slate-900/60 rounded-lg border border-slate-800 px-3 py-2 text-xs font-mono text-slate-200 placeholder-slate-600 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500/50 transition-all"
                            />
                        </div>

                        {/* Reconnect */}
                        <div className="px-4 py-3.5">
                            <button
                                type="button"
                                onClick={handleConnectClick}
                                disabled={loading}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-all duration-200 shadow-sm ${
                                    loading
                                        ? 'bg-slate-800 text-slate-500 border-slate-800 cursor-not-allowed'
                                        : 'bg-slate-800 text-slate-200 border-slate-700 hover:bg-slate-700 hover:border-slate-600 hover:text-white'
                                }`}
                            >
                                {loading ? (
                                    <>
                                        <span className="w-3.5 h-3.5 border-2 border-slate-600 border-t-slate-300 rounded-full animate-spin" aria-hidden="true" />
                                        Reconnecting…
                                    </>
                                ) : (
                                    <>
                                        <RefreshCw size={13} aria-hidden="true" />
                                        Reconnect
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>

                {/* Footer note */}
                <div className="px-4 pt-1 pb-4">
                    <p className="text-[0.62rem] text-slate-600 text-center leading-relaxed">
                        Endpoint settings are saved locally and persist across sessions.
                    </p>
                </div>
            </div>
        </div>
    );
}
