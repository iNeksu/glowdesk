import { toRgb } from "./color.ts";
import { findCustom } from "./custom.ts";
import { effectName } from "./effects.ts";
import { compile, type CustomEffect, type Sampler } from "./engine.ts";
import { MUSIC, paletteOf, shownBy } from "./follow.ts";
import { placeOf, type Light, type Look } from "./lights.ts";
import { runsAlong } from "./gallery.ts";
import { swatch } from "./swatch.ts";

/** Colors shown for a light with single LEDs, evenly spaced along it. */
const SPOTS = 9;
export const RAINBOW = [0, 60, 120, 180, 240, 300, 360].map((hue) => css(toRgb({ hue, saturation: 85 })));
const NAMED: Record<string, string> = {
  ...{ red: "rgb(255 60 50)", orange: "rgb(255 140 50)", yellow: "rgb(255 215 80)", green: "rgb(70 230 110)" },
  ...{ cyan: "rgb(70 220 235)", blue: "rgb(75 115 255)", purple: "rgb(170 95 255)", magenta: "rgb(255 80 200)", white: "rgb(255 250 240)" },
};
/** A Hue bulb does not tell what its effect looks like right now, so these are its main colors. */
const HUE: Record<string, string[]> = {
  Candle: ["rgb(255 130 40)", "rgb(255 180 95)"],
  Fireplace: ["rgb(255 80 25)", "rgb(255 155 60)"],
  Sunrise: ["rgb(255 90 60)", "rgb(255 180 85)", "rgb(255 230 190)"],
  Sparkle: ["rgb(255 225 180)", "rgb(255 255 255)"],
  Opal: ["rgb(190 220 255)", "rgb(255 205 230)", "rgb(215 255 225)"],
  Glisten: ["rgb(90 160 255)", "rgb(190 240 255)"],
  Sunset: ["rgb(255 160 70)", "rgb(255 90 80)", "rgb(150 80 200)"],
  Underwater: ["rgb(20 90 220)", "rgb(40 200 210)"],
  Cosmos: ["rgb(80 50 200)", "rgb(200 70 220)", "rgb(50 90 255)"],
  Sunbeam: ["rgb(255 190 80)", "rgb(255 235 170)"],
  Enchant: ["rgb(200 90 255)", "rgb(255 110 180)", "rgb(100 130 255)"],
};

function css(rgb: number[]) {
  return `rgb(${rgb.map((v) => Math.round(v * 255)).join(" ")})`;
}

/** The colors in the name of a built-in effect. */
function fromName(name: string) {
  const colors = name
    .toLowerCase()
    .split(/[^a-z]+/)
    .flatMap((word) => NAMED[word] ?? []);
  return HUE[name] ?? (colors.length ? colors : RAINBOW);
}

const samplers = new WeakMap<CustomEffect, Sampler>();
export function samplerOf(effect: CustomEffect) {
  let sampler = samplers.get(effect);
  if (!sampler) samplers.set(effect, (sampler = compile(effect)));
  return sampler;
}

/** The main colors of the built-in effects in a sequence. */
export const colorsOfList = (modes: string, effects: number[]) =>
  // Only Hue names its effects by number. The others need the light's own list, which a sequence does not have.
  modes === "hue"
    ? effects.flatMap((effect) => fromName(effectName({ custom: "", modes, effect, effects: [effect] } as unknown as Light)))
    : RAINBOW;

/** A custom effect at one moment, in as many colors as asked for, spread over the light's LEDs. */
export function colorsAt(effect: CustomEffect, { t, i, n }: ReturnType<typeof placeOf>, spots: number, points = spots) {
  const sampler = samplerOf(effect);
  return Array.from({ length: spots }, (_, spot) =>
    css(sampler(t, i * points + (spots > 1 ? Math.round((spot / (spots - 1)) * (points - 1)) : 0), n * points)),
  );
}

/** What the light shows at this moment, from its first LED to its last. */
export function colorsNow(light: Light): string[] {
  if (light.mode === "music" || light.mode === "screen") {
    const now = shownBy(light.id)?.colors;
    // A few are enough for a gradient this small.
    if (now?.length) return now.filter((_, led) => led % 3 === 0).map((rgb) => `rgb(${rgb.join(" ")})`);
    return colorsOfLook(light);
  }
  if (light.mode !== "effect") return [swatch(light)];
  const effect = findCustom(light.custom, light.modes);
  if (!effect) return fromName(effectName(light));
  const place = placeOf(light);
  if (effect.kind === "list") {
    const total = effect.items.reduce((sum, { seconds }) => sum + seconds, 0);
    let left = place.t % total;
    const item = effect.items.find(({ seconds }) => (left -= seconds) < 0) ?? effect.items[0];
    return fromName(effectName({ ...light, custom: "", effect: item.effect }));
  }
  const points = light.points ?? 1;
  return colorsAt(effect, place, points > 1 ? SPOTS : 1, points);
}

/** The colors of a look that is not playing right now. */
export function colorsOfLook(look: Look): string[] {
  if (look.mode === "music") {
    const { hue = 0, saturation = 0, music = MUSIC } = look;
    return paletteOf(music.palette, { hue, saturation }).map((rgb) => `rgb(${rgb.join(" ")})`);
  }
  if (look.mode === "screen") return RAINBOW;
  const effect = look.mode === "effect" && findCustom(look.custom ?? "");
  if (!effect || effect.kind === "list") return [swatch(look)];
  const sampler = samplerOf(effect);
  const along = runsAlong(effect);
  return [0, 1, 2, 3].map((k) => css(along ? sampler(2, k * 6, 24) : sampler(k * 2.5)));
}

const channels = (color: string) => color.match(/[\d.]+/g)!.slice(0, 3).map(Number);
const lifted = (rgb: number[], to: number) => {
  const lift = Math.max(1, to / Math.max(...rgb));
  return `rgb(${rgb.map((v) => Math.round(v * lift)).join(" ")})`;
};

/** Three bright colors for the background, without the dark ones. Nothing while the light is dark. */
export function softColors(colors: string[]) {
  const all = colors.map(channels);
  const top = Math.max(...all.flat());
  if (top < 12) return undefined;
  const bright = all.filter((rgb) => Math.max(...rgb) >= top * 0.45);
  return [1, 3, 5].map((sixth) => lifted(bright[Math.floor((bright.length * sixth) / 6)], 235));
}

/** The brightest of the colors, lifted so that buttons and sliders stay visible while an effect is dark. */
export function accentOf(colors: string[]) {
  const best = colors.map(channels).reduce((a, b) => (Math.max(...b) > Math.max(...a) ? b : a));
  // Nearly black has no hue worth lifting.
  return Math.max(...best) < 12 ? "rgb(148 156 176)" : lifted(best, 200);
}

export const gradient = (colors: string[], angle = "45deg") =>
  `linear-gradient(${angle}, ${(colors.length > 1 ? colors : [colors[0], colors[0]]).join(", ")})`;
