export interface LSRFeatureProperties {
    wfo: string;
    type: string;
    magf: number | null;
    county: string;
    typetext: string;
    state: string;
    remark: string | null;
    city: string;
    source: string;
    unit: string | null;
    valid: string;
    lon: number;
    lat: number;
    qualifier: string | null;
    product_id: string;
    st: string;
    magnitude: string;
}

export interface LSRFeature {
    id: string;
    type: 'Feature';
    properties: LSRFeatureProperties;
    geometry: {
        type: 'Point';
        coordinates: [number, number];
    };
}

export interface LSRGeoJSON {
    type: 'FeatureCollection';
    features: LSRFeature[];
}
