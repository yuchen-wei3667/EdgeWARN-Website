'use client';

import { EDGEWARN_API_ROUTES } from '@/config/api';

/**
 * Utility for caching API endpoints in localStorage
 */

export interface SavedEndpoint {
    id: string;
    name: string;
    apiUrl: string;
    lastUsed: number; // timestamp
}

const STORAGE_KEY = 'edgewarn-saved-endpoints';
const LAST_USED_KEY = 'edgewarn-last-endpoint';
const MAX_SAVED_ENDPOINTS = 10;


/**
 * Write to localStorage without throwing: a full or blocked store (private browsing, quota) only means
 * the list is not remembered, never that the data server is offline.
 */
function store(key: string, value: unknown): void {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Nothing to do: the server still works for this visit.
    }
}

/**
 * Get all saved endpoints from localStorage
 */
export function getSavedEndpoints(): SavedEndpoint[] {
    if (typeof window === 'undefined') return [];
    try {
        const stored = localStorage.getItem(STORAGE_KEY);
        const parsed = stored ? JSON.parse(stored) as Array<SavedEndpoint & { ewmrsUrl?: string }> : [];
        return parsed.filter(item => typeof item?.apiUrl === 'string').map(({ id, name, apiUrl, lastUsed }) => ({ id, name, apiUrl, lastUsed }));
    } catch {
        return [];
    }
}

/**
 * Save an endpoint to localStorage
 */
export function saveEndpoint(endpoint: Omit<SavedEndpoint, 'id' | 'lastUsed'>): SavedEndpoint {
    const endpoints = getSavedEndpoints();
    
    // Check if this exact endpoint already exists
    const existing = endpoints.find(
        e => e.apiUrl === endpoint.apiUrl
    );
    
    if (existing) {
        // Update the existing entry
        existing.name = endpoint.name;
        existing.lastUsed = Date.now();
        store(STORAGE_KEY, endpoints);
        return existing;
    }
    
    // Generate a unique ID (fallback for environments without crypto.randomUUID)
    const generateId = (): string => {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }
        // Fallback: use timestamp + random string
        return Date.now().toString(36) + Math.random().toString(36).substring(2, 15);
    };
    
    // Create new endpoint
    const newEndpoint: SavedEndpoint = {
        ...endpoint,
        id: generateId(),
        lastUsed: Date.now(),
    };
    
    // Add to beginning and limit total
    const updated = [newEndpoint, ...endpoints].slice(0, MAX_SAVED_ENDPOINTS);
    store(STORAGE_KEY, updated);
    
    return newEndpoint;
}

/**
 * Remove an endpoint from localStorage
 */
export function removeEndpoint(id: string): void {
    const endpoints = getSavedEndpoints();
    const updated = endpoints.filter(e => e.id !== id);
    store(STORAGE_KEY, updated);
}

/**
 * Update the last used timestamp for an endpoint
 */
export function touchEndpoint(apiUrl: string): void {
    const endpoints = getSavedEndpoints();
    const endpoint = endpoints.find(
        e => e.apiUrl === apiUrl
    );
    
    if (endpoint) {
        endpoint.lastUsed = Date.now();
        store(STORAGE_KEY, endpoints);
    }
    
    // Also save as last used endpoint for autofill
    store(LAST_USED_KEY, { apiUrl });
}

/** How long a probe waits for a server before calling it unreachable. */
const PROBE_TIMEOUT_MS = 8000;

/**
 * Asks a server whether it is ready and times the answer. Returns the round trip in ms, or null when it does
 * not answer (or answers with an error) within the timeout. Settings › Data server shows this beside each server
 * and switches only to one that answered.
 */
export async function probeEndpoint(apiUrl: string): Promise<number | null> {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
    const started = performance.now();
    try {
        const response = await fetch(`${apiUrl.replace(/\/$/, '')}${EDGEWARN_API_ROUTES.health}`, { signal: controller.signal, cache: 'no-store' });
        return response.ok ? Math.round(performance.now() - started) : null;
    } catch {
        return null;
    } finally {
        window.clearTimeout(timer);
    }
}

/**
 * Generate a default name for an endpoint based on its URL
 */
export function generateEndpointName(apiUrl: string): string {
    try {
        const url = new URL(apiUrl);
        if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
            return `Local (${url.port || '80'})`;
        }
        return url.hostname.split('.')[0] || 'Custom Endpoint';
    } catch {
        return 'Custom Endpoint';
    }
}
