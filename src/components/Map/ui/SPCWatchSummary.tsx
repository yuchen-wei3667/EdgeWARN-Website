import { ExternalLink } from 'lucide-react';
import type { SPCWatchDetails, SPCWatchSourceUrls, SPCWatchType } from '@/types';
import type { SPCWatchFetchStatus } from '@/hooks/useSPCWatchDetails';
import { getEventColors } from '@edgewarn/web-utils/alerts';
import { wrap360 } from '@/utils/helpers/geo';

interface SPCWatchSummaryProps {
    watchNumber: number | null;
    watchType: SPCWatchType;
    details: SPCWatchDetails | null;
    status: SPCWatchFetchStatus;
    sourceUrls: SPCWatchSourceUrls | null;
    hideHeader?: boolean;
}

function formatHailInches(value: number): string {
    return Number.isInteger(value) ? value.toFixed(1) : value.toString();
}

function formatMaxTops(value: number): string {
    return `${(value * 100).toLocaleString()} ft`;
}

function toCompassDirection(degrees: number): string {
    const directions = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    const normalizedDegrees = wrap360(degrees);
    const index = Math.round(normalizedDegrees / 22.5) % directions.length;
    return directions[index];
}

function formatMotionVector(value: string): string {
    const normalizedValue = value.trim();
    const compactMatch = normalizedValue.match(/^(\d{3})(\d{2,3})$/);

    if (compactMatch) {
        const degrees = Number.parseInt(compactMatch[1], 10);
        const speedKnots = Number.parseInt(compactMatch[2], 10);
        return `${toCompassDirection(degrees)} (${degrees}\u00b0) at ${speedKnots} kt`;
    }

    const separatedMatch = normalizedValue.match(/^(\d{1,3})\s*[\/\- ]\s*(\d{1,3})$/);
    if (separatedMatch) {
        const degrees = Number.parseInt(separatedMatch[1], 10);
        const speedKnots = Number.parseInt(separatedMatch[2], 10);
        return `${toCompassDirection(degrees)} (${degrees}\u00b0) at ${speedKnots} kt`;
    }

    return normalizedValue;
}

function getResolvedWatchType(details: SPCWatchDetails | null, fallbackType: SPCWatchType): string {
    if (details?.type && details.type !== 'Unknown') {
        return details.type;
    }

    return fallbackType !== 'Unknown' ? fallbackType : 'SPC';
}

export function SPCWatchSummary({
    watchNumber,
    watchType,
    details,
    status,
    sourceUrls,
    hideHeader = false,
}: SPCWatchSummaryProps) {
    if (!watchNumber) {
        return null;
    }

    const resolvedWatchType = getResolvedWatchType(details, watchType);
    const watchTitle = details?.attributes.particularlyDangerousSituation
        ? `PDS ${resolvedWatchType} Watch #${watchNumber}`
        : `${resolvedWatchType} Watch #${watchNumber}`;
    const watchColors = getEventColors(`${resolvedWatchType} Watch`, details?.attributes.particularlyDangerousSituation ? 'Extreme' : 'Severe');
    const probabilityRows = details ? [
        ['2+ Tornadoes', details.probabilities.twoOrMoreTornadoes],
        ['Strong Tornadoes', details.probabilities.strongTornadoes],
        ['10+ Wind Events', details.probabilities.tenOrMoreSevereWindEvents],
        ['65 kt+ Wind', details.probabilities.windEvents65KnotsOrMore],
        ['10+ Hail Events', details.probabilities.tenOrMoreSevereHailEvents],
        ['2 in+ Hail', details.probabilities.hailEvents2InchesOrMore],
        ['6+ Combined', details.probabilities.sixOrMoreCombinedSevereHailWindEvents],
    ].filter(([, value]) => Boolean(value)) : [];

    return (
        <div className="text-[11px] text-slate-50">
            {!hideHeader && (
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <div
                            className="text-[10px] font-semibold uppercase tracking-wide"
                            style={{ color: `${watchColors.border}cc` }}
                        >
                            SPC Watch
                        </div>
                        <div className="mt-0.5 text-sm font-semibold text-white">
                            {watchTitle}
                        </div>
                    </div>
                    {sourceUrls && (
                        <a
                            href={sourceUrls.watchPage}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-semibold uppercase tracking-wide transition-colors hover:bg-white/10"
                            style={{
                                borderColor: `${watchColors.border}33`,
                                color: `${watchColors.border}ee`,
                            }}
                        >
                            SPC
                            <ExternalLink size={12} />
                        </a>
                    )}
                </div>
            )}

            {status === 'loading' && (
                <p className={`${hideHeader ? '' : 'mt-2 '}text-slate-200/90`}>Loading SPC watch details...</p>
            )}

            {(status === 'error' || status === 'unavailable') && (
                <p className={`${hideHeader ? '' : 'mt-2 '}text-slate-200/90`}>
                    SPC watch details unavailable.
                    {sourceUrls && (
                        <>
                            {' '}
                            <a
                                href={sourceUrls.watchPage}
                                target="_blank"
                                rel="noreferrer"
                                className="font-semibold text-white underline underline-offset-2"
                                style={{ textDecorationColor: `${watchColors.border}99` }}
                            >
                                View on SPC
                            </a>
                        </>
                    )}
                </p>
            )}

            {status === 'ready' && details && (
                <div className={`${hideHeader ? '' : 'mt-2 '}space-y-2`}>
                    {probabilityRows.length > 0 && (
                        <div className="rounded-md bg-black/20 px-2 py-1.5 text-slate-100/90">
                            <div
                                className="mb-1 text-[10px] font-semibold uppercase tracking-wide"
                                style={{ color: `${watchColors.border}cc` }}
                            >
                                Hazards
                            </div>
                            <div className="space-y-0.5">
                                {probabilityRows.map(([label, value]) => (
                                    <div key={label} className="text-[11px]">
                                        {label}: <span className="font-semibold text-white">{value}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {(details.attributes.maxHailInches !== null
                        || details.attributes.maxWindGustKnots !== null
                        || details.attributes.maxTopsHundredsFeet !== null
                        || details.attributes.meanStormMotionVector) && (
                        <div className="rounded-md bg-black/20 px-2 py-1.5 text-slate-100/90">
                            <div
                                className="mb-1 text-[10px] font-semibold uppercase tracking-wide"
                                style={{ color: `${watchColors.border}cc` }}
                            >
                                Watch Details
                            </div>
                            <div className="space-y-0.5 text-[11px]">
                                {details.attributes.maxHailInches !== null && (
                                    <div>
                                        Max Hail: <span className="font-semibold text-white">{formatHailInches(details.attributes.maxHailInches)} in</span>
                                    </div>
                                )}
                                {details.attributes.maxWindGustKnots !== null && (
                                    <div>
                                        Max Wind: <span className="font-semibold text-white">{details.attributes.maxWindGustKnots} kt</span>
                                    </div>
                                )}
                                {details.attributes.maxTopsHundredsFeet !== null && (
                                    <div>
                                        Max Tops: <span className="font-semibold text-white">{formatMaxTops(details.attributes.maxTopsHundredsFeet)}</span>
                                    </div>
                                )}
                                {details.attributes.meanStormMotionVector && (
                                    <div>
                                        Motion Vector: <span className="font-semibold text-white">{formatMotionVector(details.attributes.meanStormMotionVector)}</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {details.attributes.particularlyDangerousSituation !== null && (
                        <div
                            className="text-[10px] font-semibold uppercase tracking-wide"
                            style={{ color: `${watchColors.border}dd` }}
                        >
                            PDS: {details.attributes.particularlyDangerousSituation ? 'Yes' : 'No'}
                        </div>
                    )}

                </div>
            )}
        </div>
    );
}
