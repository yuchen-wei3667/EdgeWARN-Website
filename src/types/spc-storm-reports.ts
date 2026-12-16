export type SPCStormReportType = 'tornado' | 'hail' | 'wind';

export interface SPCStormReportProperties {
    reportType: SPCStormReportType;
    reportTypeLabel: string;
    magnitude: string | null;
    location: string;
    county: string;
    state: string;
    lat: number;
    lon: number;
    comments: string | null;
    valid: string;
    displayTime: string;
}

export interface SPCStormReportFeature {
    id: string;
    type: 'Feature';
    properties: SPCStormReportProperties;
    geometry: {
        type: 'Point';
        coordinates: [number, number];
    };
}

export interface SPCStormReportsGeoJSON {
    type: 'FeatureCollection';
    features: SPCStormReportFeature[];
}
