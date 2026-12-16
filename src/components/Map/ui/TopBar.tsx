import type { Map as MapLibreMap } from 'maplibre-gl';
import { LatLonDisplay } from '../../UI/MapControls/LatLonDisplay';

interface TopBarProps {
    isConnected: boolean;
    isFlashing: boolean;
    map: MapLibreMap | null;
}

export function TopBar({
    isConnected,
    isFlashing,
    map
}: TopBarProps) {
    return (
        <div className={`ew-map-topbar ${isFlashing ? 'ew-map-topbar--live' : ''}`}>
            <div className="ew-map-topbar__coords-wrap">
                <LatLonDisplay map={map} />
            </div>
            {!isConnected && <span className="ew-map-topbar__offline">Offline</span>}
        </div>
    );
}
