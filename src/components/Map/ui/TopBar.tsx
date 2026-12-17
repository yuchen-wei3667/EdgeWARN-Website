import type { Map as MapLibreMap } from 'maplibre-gl';
import { LatLonDisplay } from '../../UI/MapControls/LatLonDisplay';

interface TopBarProps {
    isConnected: boolean;
    isFlashing: boolean;
    map: MapLibreMap | null;
    /** The map runs without EdgeWARN Core: why, said in place of "Offline" (for example "EdgeWARN-Core is not configured"). */
    coreNotice?: string | null;
}

export function TopBar({
    isConnected,
    isFlashing,
    map,
    coreNotice = null,
}: TopBarProps) {
    return (
        <div className={`ew-map-topbar ${isFlashing ? 'ew-map-topbar--live' : ''}`}>
            <div className="ew-map-topbar__coords-wrap">
                <LatLonDisplay map={map} />
            </div>
            {coreNotice
                ? <span className="ew-map-topbar__core-off" role="status">{coreNotice}</span>
                : !isConnected && <span className="ew-map-topbar__offline">Offline</span>}
        </div>
    );
}
