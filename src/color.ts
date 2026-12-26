export type Color = { hue: number; saturation: number };
export type XY = [number, number];

// sRGB primaries, D65 white. The bulb wants CIE xy with each axis scaled to 16 bits.

/** Red, green and blue from 0 to 1, at full brightness. */
export function toRgb({ hue, saturation }: Color) {
  return [5, 3, 1].map((n) => {
    const k = (n + hue / 60) % 6;
    return 1 - (saturation / 100) * Math.max(0, Math.min(k, 4 - k, 1));
  });
}

export const toRgbBytes = (color: Color) => toRgb(color).map((v) => Math.round(v * 255));

/** The other way round, with the brightest channel as `value` from 0 to 1. */
export function fromRgb([r, g, b]: number[]) {
  const value = Math.max(r, g, b);
  const range = value - Math.min(r, g, b);
  if (range < 0.005) return { hue: 0, saturation: 0, value };
  const sector = r === value ? (g - b) / range : g === value ? 2 + (b - r) / range : 4 + (r - g) / range;
  return { hue: (sector * 60 + 360) % 360, saturation: (range / value) * 100, value };
}

/** Approximates a white temperature on lights that only take RGB (Tanner Helland's fit). */
export function mirekToRgb(mirek: number) {
  const t = 1e4 / mirek;
  return [
    t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332,
    t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755,
    t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04,
  ].map((v) => Math.round(Math.min(255, Math.max(0, v))));
}

export const toXy = (color: Color) => rgbToXy(toRgb(color).map((v) => v * 255));

/** Takes channels from 0 to 255. Only their ratio matters, and they must not all be 0. */
export function rgbToXy(rgb: number[]): XY {
  const [r, g, b] = rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const x = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const sum = x + y + z;
  return [Math.round((x / sum) * 65535), Math.round((y / sum) * 65535)];
}

export function fromXy([x16, y16]: XY): Color {
  const y = Math.max(y16 / 65535, 0.0001);
  const X = x16 / 65535 / y;
  const Z = (1 - x16 / 65535 - y) / y;
  const linear = [
    3.2406 * X - 1.5372 - 0.4986 * Z,
    -0.9689 * X + 1.8758 + 0.0415 * Z,
    0.0557 * X - 0.204 + 1.057 * Z,
  ].map((v) => Math.max(0, v));
  const peak = Math.max(...linear);
  const rgb = linear.map((v) => {
    const value = v / peak;
    return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  });
  const { hue, saturation } = fromRgb(rgb);
  return { hue: Math.round(hue) % 360, saturation: Math.round(saturation) };
}
