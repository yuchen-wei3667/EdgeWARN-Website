import { createCanvas } from '@napi-rs/canvas';
import colormapBundle from '../../../../public/colormaps.json' with { type: 'json' };
import { unproject, type MapView } from '@/components/Automation/shared/camera';
import { extractColormaps } from '@edgewarn/web-utils/colormap';

/**
 * What the MRMS and NEXRAD window modules share and nothing else: the window they paint into, the
 * colormaps the map uses, and the PNG they hand to the basemap. Names neither stack.
 */

/** The window the radar is painted into (`MapView`, shared with the basemap). */
export type RadarView = MapView;

/** What each radar module returns: the image over the window's four corners, the frame it shows, the chip. */
export interface RadarWindowImage {
  png: Uint8Array;
  /** The frame time, `YYYYMMDD-HHMMSS` for MRMS or ISO 8601 for a NEXRAD sweep. Part of the cache key. */
  frame: string;
  chip: string;
}

/** `public/colormaps.json`, as the map reads it. */
export const CARD_COLORMAPS = extractColormaps(colormapBundle);

/** Image size in pixels. */
export const imageSize = (view: RadarView) => ({
  width: Math.round(view.size.width * view.scale),
  height: Math.round(view.size.height * view.scale),
});

/**
 * Fills an RGBA image of the window, one pixel at a time: `colour` gets the pixel's lon/lat and writes its
 * colour at `offset`, or leaves it transparent. In Web Mercator a row shares one latitude and a column one
 * longitude, so each is worked out once.
 */
export function paintWindow(view: RadarView, colour: (lon: number, lat: number, out: Uint8ClampedArray, offset: number) => void): Uint8ClampedArray {
  const { width, height } = imageSize(view);
  const rgba = new Uint8ClampedArray(width * height * 4);
  const lons = Array.from({ length: width }, (_, x) => unproject(view.camera, view.size, (x + 0.5) / view.scale, 0).lon);
  for (let y = 0; y < height; y++) {
    const { lat } = unproject(view.camera, view.size, 0, (y + 0.5) / view.scale);
    for (let x = 0; x < width; x++) colour(lons[x], lat, rgba, (y * width + x) * 4);
  }
  return rgba;
}

export async function encodePng(rgba: Uint8ClampedArray, width: number, height: number): Promise<Uint8Array> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(width, height);
  image.data.set(rgba);
  ctx.putImageData(image, 0, 0);
  return new Uint8Array(await canvas.encode('png'));
}
