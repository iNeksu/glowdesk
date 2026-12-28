import { mirekToRgb, toRgbBytes } from "./color.ts";
import type { Look } from "./lights.ts";

/** The CSS color that stands for a look. */
export function swatch({ mode, mirek = 300, hue = 0, saturation = 0 }: Look) {
  if (mode === "effect" || mode === "music" || mode === "screen") return "rgb(188 150 255)";
  return `rgb(${(mode === "white" ? mirekToRgb(mirek) : toRgbBytes({ hue, saturation })).join(" ")})`;
}
