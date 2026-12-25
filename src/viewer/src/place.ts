// Where the page opens and at which level, read from its address.
import {atan2, type GeoPoint, type ProfileParameters, type Vec3} from '@planet/core';

/** The slice's caves: the drained cave's mouth, in the east wall of the river's gorge. */
const DEFAULT_PLACE: GeoPoint = [0.86, 45.00055];

/** A place: latitude and longitude in degrees, and an elevation when one was asked for. */
export type Place = {readonly point: GeoPoint; readonly elevation: number | null};

/** Reads `?at=<latitude>,<longitude>[,<elevation in metres>]`. */
export function parsePlace(text: string | null): Place {
  if (text === null) return {point: DEFAULT_PLACE, elevation: null};
  const parts = text.split(',').map(part => (part.trim() === '' ? NaN : Number(part)));
  const [latitude, longitude, elevation] = parts;
  if (parts.length < 2 || parts.length > 3 || !parts.every(Number.isFinite) || Math.abs(latitude!) > 90 || Math.abs(longitude!) > 180) {
    throw new Error('?at= takes a latitude, a longitude and, if wanted, an elevation: ?at=0.86,45');
  }
  return {point: [latitude!, longitude!], elevation: elevation ?? null};
}

/** Reads `?level=`, the fixed level around the place: the finest unless a coarser one is asked for. */
export function parseLevel(text: string | null, {finestPatchLevel}: ProfileParameters): number {
  if (text === null) return finestPatchLevel;
  const level = Number(text);
  if (!/^\d+$/.test(text) || level < 1 || level > finestPatchLevel) {
    throw new Error(`?level= takes a level from 1 to ${finestPatchLevel}`);
  }
  return level;
}

/** A direction as latitude and longitude in degrees. */
export function formatPlace({x, y, z}: Vec3): string {
  const degrees = 180 / Math.PI;
  return `${(atan2(z, Math.sqrt(x * x + y * y)) * degrees).toFixed(4)}, ${(atan2(y, x) * degrees).toFixed(4)}`;
}
