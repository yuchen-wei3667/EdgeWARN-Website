import { DEFAULT_MRMS_PRODUCT } from '@edgewarn/web-utils/mrms';
import { PRECIP_TYPE_PRODUCT } from '@/utils/mrms/precipType';
import type { RiverCategory } from '@/utils/rivers/riverStage';

/**
 * Map configuration constants
 */

// Default radar product: the homepage map, the forecast radar and the interactive map's fallback
export const DEFAULT_PRODUCT = DEFAULT_MRMS_PRODUCT;

// Product the interactive map opens with (and that its links leave out); DEFAULT_PRODUCT when it is not listed
export const DEFAULT_MAP_PRODUCT = PRECIP_TYPE_PRODUCT;

// SPC Day 1 Outlook Colors (Categorical)
export const SPC_OUTLOOK_COLORS: Record<string, string> = {
    'TSTM': '#c0e8c0', // General Thunderstorms (Light Green)
    'MRGL': '#006400', // Marginal (Dark Green)
    'SLGT': '#f6f600', // Slight (Yellow)
    'ENH': '#ffbf00',  // Enhanced (Orange)
    'MDT': '#ff0000',  // Moderate (Red)
    'HIGH': '#ff00ff', // High (Magenta)
};

// WPC Excessive Rainfall Outlook Colors (shared by the map layer and the Severe dashboard)
export const WPC_ERO_COLORS: Record<string, string> = {
    'Marginal': '#00ff00',      // Green
    'Slight': '#ffff00',        // Yellow
    'Moderate': '#ff0000',      // Red
    'High': '#ff00ff'           // Pink
};

// NWS river flood categories, as NOAA's National Water Prediction Service maps draw them (shared by the map's
// river gauges and the dashboard's river card). `none` is a gauge below its action stage.
export const RIVER_STAGE_COLORS: Record<RiverCategory, string> = {
    none: '#00ff00',     // No flooding (Green)
    action: '#ffff00',   // Action stage (Yellow)
    minor: '#ff9900',    // Minor (Orange)
    moderate: '#ff0000', // Moderate (Red)
    major: '#cc33ff',    // Major (Purple)
};

// SPC Day 4-8 severe areas (15% and 30% probability of severe storms within 25 miles), shared by the map
// and the /automation/outlooks card
export const SPC_D48_COLORS: Record<string, string> = {
    '15': '#ffe066', // Yellow
    '30': '#ff9f1c', // Orange
};

// SPC Probabilistic Colors
export const SPC_PROB_COLORS: Record<string, string> = {
    '2': '#008000',   // Green
    '5': '#8b4513',   // Brown
    '10': '#ffc000',  // Yellow
    '15': '#ff0000',  // Red
    '30': '#ff00ff',  // Magenta
    '45': '#800080',  // Purple
    '60': '#104e8b',  // Blue
    'SIGN': '#000000', // Significant (Black hatched usually, using black for now)
};
