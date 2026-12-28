import { toRgbBytes } from "./color.ts";
import type { Light } from "./lights.ts";
import { PALETTES } from "./palettes.ts";

/** How a light follows the music. The styles are explained in follow.rs. */
export type MusicLook = { style: keyof typeof STYLES; palette: string; smooth: number; reverse: boolean };
/** How a light follows the screen. Without a `monitor` it is the main one. */
export type ScreenLook = { monitor: string; area: keyof typeof AREAS; smooth: number; reverse: boolean };

export const STYLES = {
  spectrum: { label: "Spectrum", help: "Low sounds take the first color and high ones the last." },
  pulse: { label: "Pulse", help: "Gets brighter with the bass while the colors drift." },
  meter: { label: "Volume", help: "Fills up as the music gets louder." },
  beat: { label: "Beat", help: "Changes color with every beat." },
};
/** Left, top, right and bottom, as a share of the screen. */
export const AREAS = {
  whole: { label: "Whole screen", sides: [0, 0, 1, 1] },
  left: { label: "Left edge", sides: [0, 0, 0.25, 1] },
  right: { label: "Right edge", sides: [0.75, 0, 1, 1] },
  top: { label: "Top edge", sides: [0, 0, 1, 0.25] },
  bottom: { label: "Bottom edge", sides: [0, 0.75, 1, 1] },
};
export const MUSIC: MusicLook = { style: "spectrum", palette: "Rainbow", smooth: 35, reverse: false };
export const SCREEN: ScreenLook = { monitor: "", area: "whole", smooth: 45, reverse: false };

/** The palette with only the color that the light has in the Color tab. */
export const OWN = "own";
const COLORS: Record<string, [number, number][]> = {
  Rainbow: [0, 45, 90, 150, 200, 250, 300].map((hue) => [hue, 100]),
  ...PALETTES,
};
export const PALETTE_NAMES = Object.keys(COLORS);
export const paletteOf = (name: string, own: Pick<Light, "hue" | "saturation">) =>
  (name === OWN ? [[own.hue, own.saturation]] : (COLORS[name] ?? COLORS.Rainbow)).map(([hue, saturation]) => toRgbBytes({ hue, saturation }));

/** Used until the light has been measured. */
const CAREFUL = { hue: 400, strip: 100, pc: 50 };

/** Mirrors `Options` in follow.rs. */
export function followOptions(light: Light) {
  const music = { ...MUSIC, ...light.music };
  const screen = { ...SCREEN, ...light.screen };
  const source = light.mode === "music" ? "music" : "screen";
  const { smooth, reverse } = source === "music" ? music : screen;
  return {
    ...{ source, smooth, reverse, brightness: light.brightness },
    interval: light.abilities?.interval ?? CAREFUL[light.kind],
    ...{ style: music.style, colors: paletteOf(music.palette, light) },
    ...{ monitor: screen.monitor, area: (AREAS[screen.area] ?? AREAS.whole).sides },
  };
}

/** What a light that follows something shows right now, as told by Rust. */
type Shown = { colors: number[][]; quiet: boolean };
const shown = new Map<string, Shown>();
const listeners = new Set<() => void>();

export const shownBy = (id: string) => shown.get(id);
export function setShown({ id, colors, quiet }: Shown & { id: string }) {
  shown.set(id, { colors, quiet });
  listeners.forEach((notify) => notify());
}
export function onShown(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}
