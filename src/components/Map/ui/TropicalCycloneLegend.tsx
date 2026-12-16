'use client';

import { useState } from 'react';
import { ChevronDown, LoaderCircle, Wind } from 'lucide-react';
import { CONE_DESCRIPTION, type CycloneStatus } from '@/utils/api/tropical-cyclones';

const INTENSITY_SCALE = [
    ['depression', 'Depression'],
    ['storm', 'Tropical storm'],
    ['hurricane', 'Hurricane'],
    ['major', 'Major hurricane'],
] as const;

export function TropicalCycloneLegend({ status }: { status: CycloneStatus }) {
    const [expanded, setExpanded] = useState(false);
    return (
        <aside aria-label="Tropical cyclone legend" className="ew-tc-legend">
            <button type="button" onClick={() => setExpanded(prev => !prev)} aria-expanded={expanded} aria-controls="cyclone-legend-details" className="ew-tc-legend__toggle">
                <span className="ew-tc-legend__icon"><Wind size={16} aria-hidden="true" /></span>
                <span className="ew-tc-legend__heading">
                    <span className="ew-tc-legend__title">Tropical cyclones</span>
                    <span role="status" className={`ew-tc-legend__status${status.level === 'error' ? ' ew-tc-legend__status--error' : ''}`}>{status.message || 'Loading NOAA/NHC forecasts…'}</span>
                </span>
                {status.level === 'loading'
                    ? <LoaderCircle size={14} className="ew-tc-legend__spinner animate-spin motion-reduce:animate-none" aria-hidden="true" />
                    : <ChevronDown size={14} className={`ew-tc-legend__chevron${expanded ? ' ew-tc-legend__chevron--open' : ''}`} aria-hidden="true" />}
            </button>
            <div id="cyclone-legend-details" hidden={!expanded} className="ew-tc-legend__details">
                <div className="ew-tc-legend__keys">
                    <span className="ew-tc-legend__key"><span className="ew-tc-legend__swatch-cone" />Uncertainty cone</span>
                    <span className="ew-tc-legend__key"><span className="ew-tc-legend__swatch-track" />Forecast track</span>
                </div>
                <div className="ew-tc-legend__scale">
                    {INTENSITY_SCALE.map(([tier, label]) => (
                        <span key={tier} className="ew-tc-legend__key"><span className={`ew-tc-legend__dot ew-tc-legend__dot--${tier}`} />{label}</span>
                    ))}
                </div>
                <p className="ew-tc-legend__note">{CONE_DESCRIPTION}</p>
                <p className="ew-tc-legend__note">Latest NHC advisory, independent of radar playback. Click a track or forecast point for details.</p>
                {status.updatedAt && <p className="ew-tc-legend__note ew-tc-legend__note--faint">Last loaded {new Date(status.updatedAt).toLocaleTimeString()}</p>}
                <a className="ew-tc-legend__link" href="https://www.nhc.noaa.gov/" target="_blank" rel="noopener noreferrer">Official NHC advisories ↗</a>
            </div>
        </aside>
    );
}
