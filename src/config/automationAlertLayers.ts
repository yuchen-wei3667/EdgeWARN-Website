import type { NexradProduct } from '@/types';

/**
 * The radar layers an `/automation/alerts` card can show, by the short token the `layer` key takes, and
 * which of them each alert offers. Strings only: this file
 * imports neither the MRMS nor the NEXRAD stack, so both sides of the route may read it.
 */

export type AlertLayerToken =
  | 'comprefqc' | 'lowest' | 'azshear' | 'rotation60' | 'mesh60' | 'posh' | 'vil' | 'echotop18' | 'lightning30'
  | 'preciprate' | 'qpe1h' | 'qpe3h' | 'qpe24h' | 'ffg1h' | 'streamflow' | 'precipflag'
  | 'nexradref' | 'nexradvel' | 'nexradcc';

/**
 * An MRMS layer names its S3 product and the chip's name for it. A NEXRAD layer names its product; its chip
 * is the moment's name, printed after the station and the angle of the sweep used ("KOKX 0.5° velocity").
 */
type AlertRadarLayer =
  | { source: 'mrms'; product: string; chip: string }
  | { source: 'nexrad'; product: NexradProduct; chip: string };

export const DEFAULT_ALERT_LAYER: AlertLayerToken = 'comprefqc';

export const ALERT_RADAR_LAYERS: Readonly<Record<AlertLayerToken, AlertRadarLayer>> = {
  comprefqc: { source: 'mrms', product: 'MergedReflectivityQCComposite_00.50', chip: 'Radar' },
  lowest: { source: 'mrms', product: 'MergedReflectivityAtLowestAltitude_00.50', chip: 'Lowest-altitude reflectivity' },
  azshear: { source: 'mrms', product: 'MergedAzShear_0-2kmAGL_00.50', chip: 'Low-level rotation' },
  rotation60: { source: 'mrms', product: 'RotationTrack60min_00.50', chip: 'Rotation 60 min' },
  mesh60: { source: 'mrms', product: 'MESH_Max_60min_00.50', chip: 'Max hail size 60 min' },
  posh: { source: 'mrms', product: 'POSH_00.50', chip: 'Severe hail chance' },
  vil: { source: 'mrms', product: 'LVL3_HighResVIL_00.50', chip: 'VIL' },
  echotop18: { source: 'mrms', product: 'EchoTop_18_00.50', chip: 'Echo tops' },
  lightning30: { source: 'mrms', product: 'LightningProbabilityNext30minGrid_scale_1', chip: 'Lightning chance 30 min' },
  preciprate: { source: 'mrms', product: 'PrecipRate_00.00', chip: 'Rain rate' },
  qpe1h: { source: 'mrms', product: 'MultiSensor_QPE_01H_Pass2_00.00', chip: 'Rain 1 h' },
  qpe3h: { source: 'mrms', product: 'MultiSensor_QPE_03H_Pass2_00.00', chip: 'Rain 3 h' },
  qpe24h: { source: 'mrms', product: 'MultiSensor_QPE_24H_Pass2_00.00', chip: 'Rain 24 h' },
  ffg1h: { source: 'mrms', product: 'FLASH_QPE_FFG01H_00.00', chip: 'Rain vs flash flood guidance 1 h' },
  streamflow: { source: 'mrms', product: 'FLASH_CREST_MAXUNITSTREAMFLOW_00.00', chip: 'Streamflow' },
  precipflag: { source: 'mrms', product: 'PrecipFlag_00.00', chip: 'Precip type' },
  nexradref: { source: 'nexrad', product: 'DBZH', chip: 'reflectivity' },
  nexradvel: { source: 'nexrad', product: 'VRADH', chip: 'velocity' },
  nexradcc: { source: 'nexrad', product: 'RHOHV', chip: 'correlation coeff.' },
};

const TORNADO_WATCH: readonly AlertLayerToken[] = ['comprefqc', 'lowest', 'echotop18', 'lightning30'];
const STATEMENT: readonly AlertLayerToken[] = ['comprefqc', 'lowest', 'mesh60', 'lightning30', 'nexradref', 'nexradvel'];
const FLOOD: readonly AlertLayerToken[] = ['comprefqc', 'preciprate', 'qpe3h', 'qpe24h', 'streamflow'];
const WINTER: readonly AlertLayerToken[] = ['comprefqc', 'lowest', 'precipflag', 'preciprate', 'nexradref'];

/**
 * Layers per `properties.event`, the default first. Emergencies and PDS warnings keep their warning's event
 * name at the NWS, so they get its list. Velocity and correlation coefficient are offered only where a
 * storm-scale signature is the point; watches cover more ground than one radar sees well, so they get none.
 */
export const ALERT_LAYERS_BY_EVENT: Readonly<Record<string, readonly AlertLayerToken[]>> = {
  'Tornado Warning': ['comprefqc', 'lowest', 'azshear', 'rotation60', 'vil', 'nexradref', 'nexradvel', 'nexradcc'],
  'Tornado Watch': TORNADO_WATCH,
  'Severe Thunderstorm Warning': ['comprefqc', 'lowest', 'mesh60', 'posh', 'vil', 'echotop18', 'azshear', 'nexradref', 'nexradvel'],
  'Severe Thunderstorm Watch': TORNADO_WATCH,
  'Special Marine Warning': ['comprefqc', 'lowest', 'azshear', 'lightning30', 'nexradref', 'nexradvel'],
  'Special Weather Statement': STATEMENT,
  'Significant Weather Advisory': STATEMENT,
  'Flash Flood Warning': ['comprefqc', 'preciprate', 'qpe1h', 'qpe3h', 'ffg1h', 'streamflow'],
  'Flash Flood Watch': FLOOD,
  'Flood Warning': FLOOD,
  'Flood Advisory': FLOOD,
  'Flood Watch': FLOOD,
  'Winter Storm Warning': WINTER,
  'Winter Storm Watch': WINTER,
  'Winter Weather Advisory': WINTER,
  'Blizzard Warning': WINTER,
  'Ice Storm Warning': WINTER,
  'Lake Effect Snow Warning': WINTER,
  'Snow Squall Warning': WINTER,
};

const DEFAULT_ONLY: readonly AlertLayerToken[] = [DEFAULT_ALERT_LAYER];

/** The layers an alert offers, by its NWS event name. Any other event gets composite reflectivity alone. */
export function alertLayersFor(event: string): readonly AlertLayerToken[] {
  return ALERT_LAYERS_BY_EVENT[event.trim()] ?? DEFAULT_ONLY;
}

export function isAlertLayerToken(value: string): value is AlertLayerToken {
  return Object.hasOwn(ALERT_RADAR_LAYERS, value);
}
