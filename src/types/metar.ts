export interface MetarEntry {
    observation_time: string;
    station: string;
    coordinates: [number, number];
    wind: {
        direction: string;
        speed: string;
        gust: string | null;
    };
    temperature: string;
    dewpoint: string;
    /** AWC's largest cloud cover (`CLR`, `FEW`, `SCT`, `BKN`, `OVC`, `OVX`...), as it sent it. */
    cover?: string | null;
    /** Present-weather groups (`-TSRA BR`), as AWC sent them. */
    weather?: string | null;
    /** Sea-level pressure, hPa. */
    slpHpa?: number | null;
}

export interface MetarData {
    type: 'metar';
    timestamp: string;
    data: MetarEntry[];
}
