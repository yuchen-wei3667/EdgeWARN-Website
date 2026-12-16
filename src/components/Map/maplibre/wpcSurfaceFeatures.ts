type WpcKind = 'high' | 'low' | 'isobar' | 'trough' | 'cold' | 'warm' | 'occluded' | 'stationary' | 'other-line';

export function tagWpcSurfaceFeature(feature: GeoJSON.Feature): GeoJSON.Feature | null {
    const geometry = feature.geometry;
    if (!geometry) return null;
    const props = feature.properties ?? {};
    const type = String(props.type ?? props.feature_type ?? props.FEATURE ?? props.feature ?? props.feat ?? props.popupconte ?? '').toUpperCase();

    if (geometry.type === 'Point') {
        if (type !== 'HIGH' && type !== 'LOW') return null;
        const pressure = Number(props.pressure);
        return {
            ...feature,
            properties: {
                ...props,
                _kind: type.toLowerCase(),
                _symbol: type === 'HIGH' ? 'H' : 'L',
                ...(props.pressure != null && Number.isFinite(pressure) ? { _pressure: String(pressure) } : {}),
            },
        };
    }

    if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString' && geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') return null;
    let kind: WpcKind = 'other-line';
    if (type.includes('ISOBAR')) kind = 'isobar';
    else if (type.includes('TROUGH') || type.includes('TROF')) kind = 'trough';
    else if (type.includes('OCCL')) kind = 'occluded';
    else if (type.includes('COLD')) kind = 'cold';
    else if (type.includes('WARM')) kind = 'warm';
    else if (type.includes('STNRY') || type.includes('STATIONARY')) kind = 'stationary';
    return { ...feature, properties: { ...props, _kind: kind } };
}
