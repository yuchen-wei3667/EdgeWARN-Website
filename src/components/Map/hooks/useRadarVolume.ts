'use client';

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { NEXRAD_VOLUME_BAND_PAD, NEXRAD_VOLUME_RANGE_M } from '@/config/nexrad';
import { VOLUME_SETTLE_MS } from '@/config/mrmsVolume';
import { timestampToDate } from '@edgewarn/web-utils/mrms';
import { lineBounds, milesOf, neededRect, paddedRect, type LatLng, type VolumeBox, type VolumeLine } from '@edgewarn/web-utils/mrms';
import { volumeAt } from '@edgewarn/web-utils/nexrad/feed';
import type { NexradVolume } from '@edgewarn/web-utils/nexrad/feed';
import { fieldInfo, type VolumeField } from '@edgewarn/web-utils/mrms';
import type { ScanChoice } from '@/utils/mrms/volume/scan';
import { getScanResolver, getVolumeClient } from '../layers/mrmsVolume/volumeClientSingleton';
import type { VolumeRegion } from '../layers/mrmsVolume/VolumeDataClient';
import type { SiteLocation } from '@edgewarn/web-utils/nexrad';
import { NEXRAD_SITE_BY_ID, boxRangeFrom, lineRangeFrom, padBand, rangeVerdict, type ShapeRange, type Sweep } from '@edgewarn/web-utils/nexrad';
import type { StationVolumeSession } from '../layers/radarVolume/StationVolumeStore';
import { getStationVolumeStore } from '../layers/radarVolume/stationVolumeSingleton';
import type { FloatingWindowsApi } from '../ui/floating';
import { useSettings } from '@/hooks/useSettings';

export type VolumeTool = 'profile' | 'box';
export type VolumeTab = 'profile' | '3d';
export type VolumeLook = 'volume' | 'shells' | 'slices';

/** The NEXRAD station whose volumes feed the tools while radar mode is on; null reads the MRMS mosaic. */
export interface RadarVolumeStation {
    siteId: string;
    /** The station's volumes (missing ones included); a timeline step is a scan inside one of them. */
    volumes: NexradVolume[];
}

interface RadarVolumeInputs {
    windows: FloatingWindowsApi;
    station: RadarVolumeStation | null;
    /** The timeline frame on screen (`YYYYMMDD-HHMMSS`). */
    frameTimestamp: string | null;
    /** The newest observed frame; forecast hours have no radar, so they show this scan. */
    latestObserved: string | null;
    inForecast: boolean;
    /** Playback is running or still loading frames. */
    busy: boolean;
}

export type TimeNote =
    | { kind: 'paused'; at: string }
    | { kind: 'latest' }
    | { kind: 'none'; at: string }
    | null;

/** A shape that reaches past what the station can see. */
export interface RangeNote {
    verdict: 'partial' | 'outside';
    siteId: string;
    /** Distance from the station to the nearest point of the shape (mi), and how far the station sees this field (mi). */
    nearMi: number;
    limitMi: number;
}

/** The station's elevations as decoded, for the views to read gates from. */
export interface PolarVolumeData {
    siteId: string;
    site: SiteLocation;
    field: Sweep[];
    /** Reflectivity for the dual-pol mask; null when the field is reflectivity. */
    refl: Sweep[] | null;
    done: boolean;
    error: string | null;
    /** `Reading elevation 4 of 14` while the volume arrives. */
    detail: string | null;
}

export interface RadarVolumeApi {
    /** Set while a NEXRAD station is the radar: the tools read its sweeps, not the MRMS mosaic. */
    station: { siteId: string } | null;
    polar: PolarVolumeData | null;
    lineRange: RangeNote | null;
    boxRange: RangeNote | null;
    /** The drawing tool that is on, if any. */
    tool: VolumeTool | null;
    setTool: (tool: VolumeTool | null) => void;
    /** At most one line and one box exist; committing a new one replaces the old. */
    line: VolumeLine | null;
    box: VolumeBox | null;
    commitLine: (line: VolumeLine) => void;
    commitBox: (box: VolumeBox) => void;
    removeLine: () => void;
    removeBox: () => void;
    field: VolumeField;
    setField: (field: VolumeField) => void;
    tab: VolumeTab | null;
    setTab: (tab: VolumeTab) => void;
    look: VolumeLook;
    setLook: (look: VolumeLook) => void;
    hideBelow: number;
    setHideBelow: (value: number) => void;
    stretch: number;
    setStretch: (value: number) => void;
    /** The point under the profile's cursor, shown on the map. */
    hover: LatLng | null;
    setHover: (point: LatLng | null) => void;
    /** Increments to ask the 3D view to restore its default camera. */
    resetViewToken: number;
    resetView: () => void;
    /** Decoded levels for the profile line and the box (and the reflectivity under a dual-pol box). */
    lineRegion: VolumeRegion | null;
    boxRegion: VolumeRegion | null;
    maskRegion: VolumeRegion | null;
    /** Actual scan of each field in use. */
    scans: Partial<Record<VolumeField, ScanChoice | null>>;
    timeNote: TimeNote;
    /** Bumps whenever any region gains a level, so views know to redraw. */
    dataVersion: number;
    isOpen: boolean;
}

const FIELD_MOMENT: Record<VolumeField, string> = { reflectivity: 'REF', zdr: 'ZDR', rhohv: 'RHO' };

function rangeNote(siteId: string, range: ShapeRange | null, limitM: number): RangeNote | null {
    if (!range) return null;
    const verdict = rangeVerdict(range, limitM);
    return verdict === 'inside' ? null : { verdict, siteId, nearMi: milesOf(range.nearM), limitMi: milesOf(limitM) };
}

const stampKey = (line: VolumeLine | null) => (line ? `${line.a.lat},${line.a.lng},${line.b.lat},${line.b.lng}` : '');
const boxKey = (box: VolumeBox | null) => (box ? `${box.west},${box.south},${box.east},${box.north}` : '');

/** State and data for the vertical profile and 3D volume tools. */
export function useRadarVolume({ windows, station, frameTimestamp, latestObserved, inForecast, busy }: RadarVolumeInputs): RadarVolumeApi {
    const isOpen = windows.isOpen('volume');
    const { open: openWindow } = windows;
    const [tool, setTool] = useState<VolumeTool | null>(null);
    const [line, setLine] = useState<VolumeLine | null>(null);
    const [box, setBox] = useState<VolumeBox | null>(null);
    const [field, setField] = useState<VolumeField>('reflectivity');
    const [tab, setTabState] = useState<VolumeTab>('profile');
    const [look, setLook] = useState<VolumeLook>('volume');
    // The threshold and stretch start from Settings › Layers and colours › 3D volume, and follow it when it changes.
    const { settings } = useSettings();
    const [hideBelow, setHideBelow] = useState(() => settings.volumeHideBelowDbz);
    const [stretch, setStretch] = useState<number>(() => settings.volumeHeightStretch);
    const [seenVolumeDefaults, setSeenVolumeDefaults] = useState({ hide: settings.volumeHideBelowDbz, stretch: settings.volumeHeightStretch });
    if (seenVolumeDefaults.hide !== settings.volumeHideBelowDbz || seenVolumeDefaults.stretch !== settings.volumeHeightStretch) {
        if (seenVolumeDefaults.hide !== settings.volumeHideBelowDbz) setHideBelow(settings.volumeHideBelowDbz);
        if (seenVolumeDefaults.stretch !== settings.volumeHeightStretch) setStretch(settings.volumeHeightStretch);
        setSeenVolumeDefaults({ hide: settings.volumeHideBelowDbz, stretch: settings.volumeHeightStretch });
    }
    const [hover, setHover] = useState<LatLng | null>(null);
    const [resetViewToken, setResetViewToken] = useState(0);
    const [scans, setScans] = useState<Partial<Record<VolumeField, ScanChoice | null>>>({});
    const [settled, setSettled] = useState<string | null>(null);
    const [regions, setRegions] = useState<{ line: VolumeRegion | null; box: VolumeRegion | null; mask: VolumeRegion | null }>({ line: null, box: null, mask: null });
    const [dataVersion, bump] = useReducer((n: number) => n + 1, 0);
    const generation = useRef(0);
    const [session, setSession] = useState<StationVolumeSession | null>(null);
    const stationId = station?.siteId ?? null;
    const stationVolumes = useRef<NexradVolume[]>([]);
    stationVolumes.current = station?.volumes ?? [];
    const volumeCount = station?.volumes.length ?? 0;
    const site = useMemo<SiteLocation | null>(() => {
        const info = stationId ? NEXRAD_SITE_BY_ID.get(stationId) : undefined;
        return info ? { lat: info.lat, lon: info.lon, elevationMeters: info.elevationMeters } : null;
    }, [stationId]);

    const hasShape = line !== null || box !== null;
    const activeTab: VolumeTab | null = tab === '3d' && box ? '3d' : line ? 'profile' : box ? '3d' : null;

    const commitLine = useCallback((next: VolumeLine) => {
        setLine(next);
        setTabState('profile');
        openWindow('volume');
    }, [openWindow]);
    const commitBox = useCallback((next: VolumeBox) => {
        setBox(next);
        setTabState('3d');
        openWindow('volume');
    }, [openWindow]);
    const removeLine = useCallback(() => { setLine(null); setHover(null); }, []);
    const removeBox = useCallback(() => setBox(null), []);
    const resetView = useCallback(() => setResetViewToken((n) => n + 1), []);

    // Closing the window removes both shapes and stops every download.
    const wasOpen = useRef(false);
    useEffect(() => {
        if (isOpen) {
            wasOpen.current = true;
            return;
        }
        if (!wasOpen.current) return;
        wasOpen.current = false;
        setLine(null);
        setBox(null);
        setHover(null);
        setScans({});
        setSettled(null);
        setRegions({ line: null, box: null, mask: null });
        setSession(null);
        getVolumeClient().release();
        getStationVolumeStore().release();
    }, [isOpen]);

    // Another radar (or none): what was read from the old one says nothing about the new one.
    const lastSource = useRef(stationId);
    useEffect(() => {
        if (lastSource.current === stationId) return;
        lastSource.current = stationId;
        setScans({});
        setSettled(null);
        setRegions({ line: null, box: null, mask: null });
        setSession(null);
        getVolumeClient().release();
        getStationVolumeStore().release();
    }, [stationId]);

    // The timeline frame must hold still before its scan is fetched; the first frame goes straight through.
    const target = inForecast ? latestObserved : frameTimestamp;
    useEffect(() => {
        if (!hasShape || !target) return;
        if (settled === null) {
            setSettled(target);
            return;
        }
        if (busy || settled === target) return;
        const timer = setTimeout(() => setSettled(target), VOLUME_SETTLE_MS);
        return () => clearTimeout(timer);
    }, [hasShape, busy, target, settled]);

    // A dual-pol box also needs reflectivity, for the mask.
    const dualPolBox = box !== null && fieldInfo(field).dualPol;
    const neededFields = useMemo<VolumeField[]>(() => {
        if (!hasShape) return [];
        return dualPolBox ? [field, 'reflectivity'] : [field];
    }, [hasShape, dualPolBox, field]);
    const neededKey = neededFields.join(',');

    useEffect(() => {
        if (!settled || neededFields.length === 0) return;
        if (stationId) {
            // Radar mode: the timeline steps through scans of one elevation; the tools read the volume the scan is in.
            const volume = volumeAt(stationVolumes.current, settled);
            const choice = volume ? { stamp: volume.id, ms: timestampToDate(volume.id).getTime(), gapMs: 0 } : null;
            setScans((previous) => {
                let next = previous;
                for (const f of neededFields) {
                    if (previous[f] !== undefined && (previous[f]?.stamp ?? null) === (choice?.stamp ?? null)) continue;
                    if (next === previous) next = { ...previous };
                    next[f] = choice;
                }
                return next;
            });
            return;
        }
        let cancelled = false;
        const resolver = getScanResolver();
        const frameMs = timestampToDate(settled).getTime();
        void Promise.all(neededFields.map(async (f) => {
            try {
                let choice = await resolver.scanFor(f, frameMs);
                if (!choice && inForecast) choice = await resolver.latestScan(f, Date.now());
                return [f, choice] as const;
            } catch {
                return [f, null] as const;
            }
        })).then((entries) => {
            if (cancelled) return;
            setScans((previous) => {
                let next = previous;
                for (const [f, choice] of entries) {
                    if (previous[f] !== undefined && (previous[f]?.stamp ?? null) === (choice?.stamp ?? null)) continue;
                    if (next === previous) next = { ...previous };
                    next[f] = choice;
                }
                return next;
            });
        });
        return () => { cancelled = true; };
        // neededKey stands in for neededFields
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settled, neededKey, inForecast, stationId, volumeCount]);

    // Request the line's and the box's regions whenever a shape, the field or the scan changes.
    const lineKey = stampKey(line);
    const shapeKey = boxKey(box);
    const fieldScan = scans[field]?.stamp ?? null;
    const maskScan = scans.reflectivity?.stamp ?? null;
    useEffect(() => {
        if (!isOpen || stationId) return;
        const client = getVolumeClient();
        const next = { line: null as VolumeRegion | null, box: null as VolumeRegion | null, mask: null as VolumeRegion | null };
        if (line && fieldScan) {
            const needed = neededRect(lineBounds(line));
            if (needed) next.line = client.request({ field, scan: fieldScan, needed, padded: paddedRect(needed), owner: 'line', generation: ++generation.current });
        }
        if (box && fieldScan) {
            const needed = neededRect(box);
            if (needed) {
                const padded = paddedRect(needed);
                next.box = client.request({ field, scan: fieldScan, needed, padded, owner: 'box', generation: ++generation.current });
                if (dualPolBox && maskScan) {
                    next.mask = client.request({ field: 'reflectivity', scan: maskScan, needed, padded, owner: 'box-mask', generation: ++generation.current });
                }
            }
        }
        setRegions((previous) => (previous.line === next.line && previous.box === next.box && previous.mask === next.mask ? previous : next));
        // The shapes are compared by key; their objects only change when drawn again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, stationId, lineKey, shapeKey, field, fieldScan, maskScan, dualPolBox]);

    // Radar mode: does each shape lie inside what the station sees? The check needs no download.
    const fieldMoment = FIELD_MOMENT[field];
    const limitM = NEXRAD_VOLUME_RANGE_M[fieldMoment];
    const lineSpan = useMemo(
        () => (stationId && site && line ? lineRangeFrom(site, line.a, line.b) : null),
        // the line is compared by key; its object only changes when drawn again
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [stationId, site, lineKey],
    );
    const boxSpan = useMemo(
        () => (stationId && site && box ? boxRangeFrom(site, box) : null),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the box is compared by key, like the line.
        [stationId, site, shapeKey],
    );
    const lineRange = useMemo(() => (stationId ? rangeNote(stationId, lineSpan, limitM) : null), [stationId, lineSpan, limitM]);
    const boxRange = useMemo(() => (stationId ? rangeNote(stationId, boxSpan, limitM) : null), [stationId, boxSpan, limitM]);
    const lineVerdict = lineRange?.verdict ?? null;
    const boxVerdict = boxRange?.verdict ?? null;

    // Radar mode: one download of every elevation of the volume under the playhead, for whichever shapes are in range.
    useEffect(() => {
        if (!isOpen || !stationId || !site) { setSession(null); return; }
        const volume = fieldScan ? stationVolumes.current.find((v) => v.id === fieldScan && v.source !== 'missing') : undefined;
        const lineIn = line !== null && lineVerdict !== 'outside';
        const boxIn = box !== null && boxVerdict !== 'outside';
        if (!volume || !(lineIn || boxIn)) { setSession(null); return; }
        const moments = boxIn && dualPolBox ? [fieldMoment, 'REF'] : [fieldMoment];
        // Only the gates the shapes in range can see are kept.
        const spans = [lineIn ? lineSpan : null, boxIn ? boxSpan : null].filter((span): span is ShapeRange => span !== null);
        const band = padBand(spans, limitM, NEXRAD_VOLUME_BAND_PAD);
        setSession(getStationVolumeStore().open(stationId, site, volume, moments, band));
        // The shapes are compared by key and verdict; their objects only change when drawn again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, stationId, site, fieldScan, fieldMoment, lineKey, shapeKey, lineVerdict, boxVerdict, dualPolBox, volumeCount]);

    useEffect(() => {
        if (!isOpen || !session) return;
        return getStationVolumeStore().subscribe((changed) => { if (changed === session) bump(); });
    }, [isOpen, session]);

    const polar = useMemo<PolarVolumeData | null>(() => {
        if (!session || !site || !stationId) return null;
        return {
            siteId: stationId, site, field: session.sweeps(fieldMoment),
            refl: fieldMoment === 'REF' ? null : session.sweeps('REF'),
            done: session.done, error: session.error, detail: session.detail,
        };
        // dataVersion changes as elevations arrive; the session keeps its own arrays
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session, site, stationId, fieldMoment, dataVersion]);

    useEffect(() => {
        if (!isOpen) return;
        return getVolumeClient().subscribe((region) => {
            if (region === regions.line || region === regions.box || region === regions.mask) bump();
        });
    }, [isOpen, regions]);

    const setTab = useCallback((next: VolumeTab) => setTabState(next), []);

    // Which note, if any, explains why the scan is not the one under the playhead.
    const clock = (stamp: string | null) => (stamp ? `${stamp.slice(9, 11)}:${stamp.slice(11, 13)}Z` : '');
    let timeNote: TimeNote = null;
    if (hasShape) {
        if (busy) timeNote = { kind: 'paused', at: clock(settled) };
        else if (inForecast) timeNote = { kind: 'latest' };
        else if (scans[field] === null) timeNote = { kind: 'none', at: clock(settled ?? target) };
    }

    return {
        station: stationId ? { siteId: stationId } : null, polar, lineRange, boxRange,
        tool, setTool, line, box, commitLine, commitBox, removeLine, removeBox,
        field, setField, tab: activeTab, setTab, look, setLook, hideBelow, setHideBelow, stretch, setStretch,
        hover, setHover, resetViewToken, resetView,
        lineRegion: regions.line, boxRegion: regions.box, maskRegion: regions.mask,
        scans, timeNote, dataVersion, isOpen,
    };
}
