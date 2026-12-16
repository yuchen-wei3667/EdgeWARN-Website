'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LOCATIONS_KEY, makeLocation, parseLocations, serializeLocations, type LocationDraft, type ViewerLocation } from './viewerLocations';

function read(): ViewerLocation[] {
    try { return parseLocations(window.localStorage.getItem(LOCATIONS_KEY)); } catch { return []; }
}

/** The saved locations, kept in this browser. Storage that is unavailable leaves the list for this visit only. */
export function useViewerLocations() {
    const [locations, setLocations] = useState<ViewerLocation[]>(read);
    const listRef = useRef(locations);
    useEffect(() => {
        listRef.current = locations;
        try { window.localStorage.setItem(LOCATIONS_KEY, serializeLocations(locations)); } catch { /* storage unavailable */ }
    }, [locations]);

    /** Adds a location. Returns why it could not be added, or null. */
    const add = useCallback((draft: LocationDraft): string | null => {
        const made = makeLocation(draft, listRef.current, crypto.randomUUID());
        if (!made.ok) return made.message;
        listRef.current = [...listRef.current, made.location];
        setLocations(listRef.current);
        return null;
    }, []);
    const remove = useCallback((id: string) => setLocations(current => current.filter(l => l.id !== id)), []);
    return { locations, add, remove };
}
