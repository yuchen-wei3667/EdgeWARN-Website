/**
 * The layer picker's tabs, in tab-strip order: imagery first, then what is happening now, then
 * analyses and outlooks, with the seasonal tab last. Nothing persists a category id (the picker
 * keeps the open tab in component state), so renaming one only touches this file.
 */
type LayerCategory = 'radar' | 'satellite' | 'edgewarn' | 'hazards' | 'precipitation' | 'forecasts' | 'observations' | 'winter';

interface LayerCategoryConfig {
    id: LayerCategory;
    label: string;
    /** Extra words the search box matches for every layer in the tab, so renaming a tab loses no hits. */
    searchAliases: readonly string[];
}

interface LayerItemConfig {
    id: string;
    label: string;
    searchTerms: string[];
}

const LAYER_CATEGORIES: LayerCategoryConfig[] = [
    { id: 'radar', label: 'Radar', searchAliases: ['radar', 'reflectivity', 'mrms'] },
    { id: 'satellite', label: 'Satellite', searchAliases: ['satellite', 'goes', 'imagery'] },
    { id: 'edgewarn', label: 'EdgeWARN', searchAliases: ['edgewarn', 'nowcast', 'storm cells', 'severe'] },
    { id: 'hazards', label: 'Hazards', searchAliases: ['alert', 'alerts', 'warning', 'watch', 'advisory', 'severe', 'hazard', 'reports', 'discussion'] },
    { id: 'precipitation', label: 'Precipitation', searchAliases: ['precipitation', 'rain', 'rainfall', 'qpe', 'flash flood', 'mrms'] },
    { id: 'forecasts', label: 'Forecasts', searchAliases: ['forecast', 'outlook', 'spc', 'wpc', 'ero'] },
    { id: 'observations', label: 'Observations', searchAliases: ['observation', 'observations', 'surface', 'analysis', 'metar', 'mrms'] },
    { id: 'winter', label: 'Winter', searchAliases: ['winter', 'snow', 'ice'] },
];

const LAYER_CONFIGS: LayerItemConfig[] = [
    { id: 'nexrad_station_radar', label: 'NEXRAD Station Radar', searchTerms: ['nexrad', 'station', 'radar', 'level 2', 'level 3', 'sweep', 'reflectivity', 'velocity', 'wsr-88d'] },
    { id: 'tdwr_station_radar', label: 'TDWR Airport Radar', searchTerms: ['tdwr', 'terminal doppler', 'airport', 'faa', 'station', 'radar', 'level 3', 'sweep', 'reflectivity', 'velocity', 'microburst', 'wind shear'] },
    { id: 'GOES_RGB_TrueColor', label: 'True Color', searchTerms: ['goes', 'satellite', 'rgb', 'composite', 'true color', 'natural', 'visible', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_RGB_Airmass', label: 'Airmass RGB', searchTerms: ['goes', 'satellite', 'rgb', 'composite', 'airmass', 'air mass', 'jet', 'dry slot', 'stratospheric', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_RGB_DayCloudPhase', label: 'Day Cloud Phase', searchTerms: ['goes', 'satellite', 'rgb', 'composite', 'day cloud phase', 'dcp', 'ice', 'glaciation', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_RGB_Sandwich', label: 'Sandwich RGB', searchTerms: ['goes', 'satellite', 'rgb', 'composite', 'sandwich', 'overshooting', 'convection', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_RGB_NightMicrophysics', label: 'NT Microphysics', searchTerms: ['goes', 'satellite', 'rgb', 'composite', 'night', 'nighttime', 'microphysics', 'fog', 'stratus', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_RGB_SimpleWaterVapor', label: 'Simple WV', searchTerms: ['goes', 'satellite', 'rgb', 'composite', 'simple', 'water vapor', 'wv', 'moisture', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C01_Reflectance', label: 'Visible (blue)', searchTerms: ['goes', 'satellite', 'visible', 'blue', 'abi', 'c01', 'reflectance', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C02_Reflectance', label: 'Visible (red)', searchTerms: ['goes', 'satellite', 'visible', 'red', 'abi', 'c02', 'reflectance', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C03_Reflectance', label: 'Veggie (NIR)', searchTerms: ['goes', 'satellite', 'veggie', 'nir', 'near infrared', 'c03', 'reflectance', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C04_Reflectance', label: 'Cirrus (NIR)', searchTerms: ['goes', 'satellite', 'cirrus', 'nir', 'near infrared', 'c04', 'reflectance', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C05_Reflectance', label: 'Snow/Ice (NIR)', searchTerms: ['goes', 'satellite', 'snow', 'ice', 'nir', 'c05', 'reflectance', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C06_Reflectance', label: 'Particle Size (NIR)', searchTerms: ['goes', 'satellite', 'particle', 'size', 'nir', 'c06', 'reflectance', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C07_BrightnessTemp', label: 'Shortwave IR', searchTerms: ['goes', 'satellite', 'shortwave', 'ir', 'infrared', 'c07', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C08_BrightnessTemp', label: 'Upper-level WV', searchTerms: ['goes', 'satellite', 'upper', 'water vapor', 'wv', 'c08', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C09_BrightnessTemp', label: 'Mid-level WV', searchTerms: ['goes', 'satellite', 'mid', 'water vapor', 'wv', 'c09', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C10_BrightnessTemp', label: 'Lower-level WV', searchTerms: ['goes', 'satellite', 'lower', 'water vapor', 'wv', 'c10', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C11_BrightnessTemp', label: 'CLD Top Phase', searchTerms: ['goes', 'satellite', 'cloud top phase', 'c11', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C12_BrightnessTemp', label: 'Ozone', searchTerms: ['goes', 'satellite', 'ozone', 'c12', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C13_BrightnessTemp', label: 'Clean (LWIR)', searchTerms: ['goes', 'satellite', 'clean', 'lwir', 'infrared', 'c13', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C14_BrightnessTemp', label: 'Long-wave IR', searchTerms: ['goes', 'satellite', 'longwave', 'ir', 'infrared', 'c14', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C15_BrightnessTemp', label: 'Dirty (LWIR)', searchTerms: ['goes', 'satellite', 'dirty', 'lwir', 'infrared', 'c15', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'GOES_ABI_C16_BrightnessTemp', label: 'CO2 (LWIR)', searchTerms: ['goes', 'satellite', 'co2', 'carbon dioxide', 'lwir', 'infrared', 'c16', 'brightness', 'temp', 'sector', 'meso', 'mesoscale', 'm1', 'm2', 'conus'] },
    { id: 'storm_cells', label: 'Storm Cells', searchTerms: ['edgewarn', 'storm', 'cell', 'cells', 'detection', 'tracking', 'probsevere'] },
    { id: 'stormprob', label: 'StormProb', searchTerms: ['edgewarn', 'stormprob', 'storm', 'probability', 'ensemble', 'swath', 'forecast', 'nowcast', 'track'] },
    { id: 'tropical_cyclones', label: 'Tropical Cyclones', searchTerms: ['nhc', 'noaa', 'hurricane', 'tropical', 'cyclone', 'cone', 'uncertainty', 'track'] },
    { id: 'spc_day1', label: 'SPC Day 1', searchTerms: ['spc', 'convective', 'outlook', 'day 1', 'storm', 'tornado', 'hail', 'wind'] },
    { id: 'spc_day2', label: 'SPC Day 2', searchTerms: ['spc', 'convective', 'outlook', 'day 2', 'storm'] },
    { id: 'spc_day3', label: 'SPC Day 3', searchTerms: ['spc', 'convective', 'outlook', 'day 3', 'storm'] },
    { id: 'spc_day4', label: 'SPC Day 4', searchTerms: ['spc', 'convective', 'outlook', 'day 4', 'probability', 'severe'] },
    { id: 'spc_day5', label: 'SPC Day 5', searchTerms: ['spc', 'convective', 'outlook', 'day 5', 'probability', 'severe'] },
    { id: 'spc_day6', label: 'SPC Day 6', searchTerms: ['spc', 'convective', 'outlook', 'day 6', 'probability', 'severe'] },
    { id: 'spc_day7', label: 'SPC Day 7', searchTerms: ['spc', 'convective', 'outlook', 'day 7', 'probability', 'severe'] },
    { id: 'spc_day8', label: 'SPC Day 8', searchTerms: ['spc', 'convective', 'outlook', 'day 8', 'probability', 'severe'] },
    { id: 'spc_storm_reports', label: 'SPC Storm Reports', searchTerms: ['spc', 'storm reports', 'tornado', 'hail', 'wind', 'current day', 'reports'] },
    { id: 'storm_reports', label: 'Storm Reports at Map Time', searchTerms: ['storm reports', 'lsr', 'spc', 'tornado', 'hail', 'wind', 'archive', 'map time', 'reports'] },
    { id: 'warning_replay', label: 'Warning Replay', searchTerms: ['warning replay', 'archive', 'past warnings', 'storm based warning', 'polygon', 'verification', 'lead time', 'iem'] },
    { id: 'mcd', label: 'SPC MCD', searchTerms: ['spc', 'mcd', 'mesoscale', 'discussion'] },
    { id: 'wpc_mpd', label: 'WPC MPD', searchTerms: ['wpc', 'mpd', 'mesoscale', 'precipitation', 'discussion', 'flash flood', 'heavy rain'] },
    { id: 'ero_day1', label: 'WPC ERO Day 1', searchTerms: ['wpc', 'ero', 'excessive', 'rainfall', 'day 1', 'rain', 'flood'] },
    { id: 'ero_day2', label: 'WPC ERO Day 2', searchTerms: ['wpc', 'ero', 'excessive', 'rainfall', 'day 2', 'rain', 'flood'] },
    { id: 'ero_day3', label: 'WPC ERO Day 3', searchTerms: ['wpc', 'ero', 'excessive', 'rainfall', 'day 3', 'rain', 'flood'] },
    { id: 'ero_day4', label: 'WPC ERO Day 4', searchTerms: ['wpc', 'ero', 'excessive', 'rainfall', 'day 4', 'rain', 'flood'] },
    { id: 'ero_day5', label: 'WPC ERO Day 5', searchTerms: ['wpc', 'ero', 'excessive', 'rainfall', 'day 5', 'rain', 'flood'] },
    { id: 'lightning', label: 'Lightning Flashes', searchTerms: ['lightning', 'flash', 'flashes', 'glm', 'goes', 'nldn', 'cloud to ground', 'strike', 'thunderstorm'] },
    { id: 'station_plots', label: 'METAR', searchTerms: ['station plot', 'station model', 'metar', 'surface', 'temperature', 'wind barb', 'sky cover', 'pressure', 'dewpoint', 'observation'] },
    { id: 'cocorahs', label: 'CoCoRaHS Reports', searchTerms: ['cocorahs', 'precipitation', 'rain gauge', 'daily rain', 'citizen science', 'snow report'] },
    { id: 'lsr', label: 'Local Storm Reports', searchTerms: ['lsr', 'local storm report', 'storm reports', 'hail', 'wind damage', 'tornado reports', 'spotter'] },
    { id: 'nws_alerts', label: 'NWS Alerts', searchTerms: ['nws', 'alert', 'warning', 'watch', 'advisory', 'weather'] },
    { id: 'wpc_surface', label: 'WPC Surface Analysis', searchTerms: ['wpc', 'surface', 'analysis', 'fronts', 'pressure', 'isobars'] },
    { id: 'gibs_sst', label: 'Sea Surface Temperature', searchTerms: ['sst', 'sea surface', 'ocean', 'marine', 'water temperature', 'gulf stream', 'gibs', 'nasa', 'mursst'] },
    { id: 'usgs_gauges', label: 'USGS Stream Gauges', searchTerms: ['usgs', 'nwis', 'gauge', 'streamflow', 'discharge', 'river', 'cubic feet', 'stream'] },
    { id: 'river_stages', label: 'River Flood Stages', searchTerms: ['river', 'flood', 'flooding', 'stage', 'crest', 'forecast', 'gauge', 'nwps', 'ahps', 'hydrograph', 'tide', 'noaa'] },
    { id: 'wssi_day1', label: 'WSSI Day 1', searchTerms: ['wssi', 'winter', 'storm', 'severity', 'index', 'day 1'] },
    { id: 'wssi_day2', label: 'WSSI Day 2', searchTerms: ['wssi', 'winter', 'storm', 'severity', 'index', 'day 2'] },
    { id: 'wssi_day3', label: 'WSSI Day 3', searchTerms: ['wssi', 'winter', 'storm', 'severity', 'index', 'day 3'] },
    { id: 'nohrsc_depth', label: 'Snow Depth', searchTerms: ['nohrsc', 'snow', 'depth', 'analysis', 'snodas'] },
    { id: 'nohrsc_swe', label: 'Snow Water Equivalent', searchTerms: ['nohrsc', 'snow', 'water', 'equivalent', 'swe', 'snodas'] },
    { id: 'snow_prob', label: 'Snow Probability', searchTerms: ['snow', 'probability', 'snowfall', 'wpc', 'winter'] },
    { id: 'ice_prob', label: 'Ice Probability', searchTerms: ['ice', 'probability', 'freezing', 'wpc', 'winter'] },
];

export { LAYER_CATEGORIES, LAYER_CONFIGS, type LayerCategory };
