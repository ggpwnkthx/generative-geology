// The colours of what the products hold. A colour is a material's, or water's over it.
import {fluidCode, MATERIAL_NAMES, type MaterialName} from '@planet/core';

export type Color = readonly [red: number, green: number, blue: number];

const MATERIAL_COLORS: Readonly<Record<MaterialName, Color>> = {
  /** An opening, where a patch is too coarse for its bricks to be drawn. */
  void: [0.08, 0.06, 0.06],
  sediment: [0.45, 0.43, 0.24],
  sandstone: [0.62, 0.4, 0.22],
  limestone: [0.6, 0.62, 0.56],
  shale: [0.3, 0.32, 0.38],
  granite: [0.6, 0.44, 0.42],
  basalt: [0.2, 0.25, 0.26],
  ore: [0.85, 0.62, 0.1],
  calcite: [0.86, 0.86, 0.8],
};
const COLORS: readonly Color[] = MATERIAL_NAMES.map(name => MATERIAL_COLORS[name]);

const WATER: Color = [0.04, 0.2, 0.55];
const LAVA: Color = [1, 0.3, 0.03];

export function mix(a: Color, b: Color, share: number): Color {
  return [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share, a[2] + (b[2] - a[2]) * share];
}

/** The ground of a patch. Below sea level it is seen through water, the bluer the deeper. */
export function groundColor(material: number, heightMeters: number): Color {
  const color = COLORS[material] ?? COLORS[0]!;
  return heightMeters >= 0 ? color : mix(color, WATER, Math.min(0.85, 0.35 - heightMeters / 4_000));
}

/** The wall of a cavity or a dig: the rock it is in, tinted by what stands against it. */
export function wallColor(material: number, fluid: number): Color {
  const color = COLORS[material] ?? COLORS[0]!;
  if (fluid === fluidCode('water')) return mix(color, WATER, 0.75);
  if (fluid === fluidCode('lava')) return mix(color, LAVA, 0.75);
  return color;
}
