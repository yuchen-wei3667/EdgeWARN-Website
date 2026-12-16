export interface CoCoRaHSFeatureProperties {
    stationId: string;
    stationName: string;
    network: string;
    valid: string;
    precipitation24h: number | null;
    snow24h: number | null;
    snowDepth: number | null;
    reportHourLocal: number | null;
}

export interface CoCoRaHSFeature {
    id: string;
    type: 'Feature';
    properties: CoCoRaHSFeatureProperties;
    geometry: {
        type: 'Point';
        coordinates: [number, number];
    };
}
