import { compileCode, heartbeat } from "./code.ts";
import { fromRgb, rgbToXy, toRgb, type XY } from "./color.ts";
import { mixColors, noise, random } from "./math.ts";

export const EASES = {
  smooth: { label: "Smooth", run: (x: number) => x * x * (3 - 2 * x) },
  linear: { label: "Even", run: (x: number) => x },
  in: { label: "Slow start", run: (x: number) => x * x * x },
  out: { label: "Slow end", run: (x: number) => 1 - (1 - x) ** 3 },
  bounce: {
    label: "Bounce",
    run: (x: number) => 1 - Math.abs(Math.cos(x * Math.PI * 2.5)) * (1 - x) ** 1.5,
  },
  jump: { label: "Jump", run: () => 0 },
};
export type Ease = keyof typeof EASES;

/** A color that changes into the next one. Percentages except for degrees and seconds. */
export type Stop = { hue: number; saturation: number; brightness: number; seconds: number; hold: number; ease: Ease };

type Field = { key: string; label: string; min: number; max: number; step: number; unit: string; start: number };
type MotionKind = {
  label: string;
  help: string;
  fields: Field[];
  run: (rgb: number[], t: number, values: Record<string, number>, seed: number) => number[];
};
const field = (key: string, label: string, [min, max, step]: number[], unit: string, start: number): Field => ({
  ...{ key, label, min, max, step, unit, start },
});
const scale = (rgb: number[], by: number) => rgb.map((v) => v * by);
/** Changes the hue and saturation and keeps the brightness. */
function recolor(rgb: number[], change: (hue: number, saturation: number) => [number, number]) {
  const { hue, saturation, value } = fromRgb(rgb);
  const [h, s] = change(hue, saturation);
  return scale(toRgb({ hue: ((h % 360) + 360) % 360, saturation: Math.min(100, Math.max(0, s)) }), value);
}
const swing = (x: number) => 0.5 - 0.5 * Math.cos(2 * Math.PI * x);

/** Everything a visual effect can add on top of its colors. The editor builds its controls from this list. */
export const MOTIONS = {
  breathe: {
    label: "Breathe",
    help: "Brightness rises and falls like a slow breath.",
    fields: [field("seconds", "Every", [0.5, 20, 0.1], "s", 4), field("depth", "Depth", [0, 100, 1], "%", 60)],
    run: (rgb, t, { seconds, depth }) => scale(rgb, 1 - (depth / 100) * swing(t / seconds)),
  },
  heartbeat: {
    label: "Heartbeat",
    help: "Two quick swells, then a rest.",
    fields: [field("seconds", "Every", [0.7, 5, 0.1], "s", 1.4), field("depth", "Depth", [0, 100, 1], "%", 70)],
    run: (rgb, t, { seconds, depth }) => scale(rgb, 1 - (depth / 100) * (1 - heartbeat((t / seconds) % 1))),
  },
  flicker: {
    label: "Flicker",
    help: "Uneven brightness, like a flame.",
    fields: [field("speed", "Speed", [0.2, 10, 0.1], "/s", 3), field("depth", "Depth", [0, 100, 1], "%", 40)],
    // Two layers of noise look less regular than one.
    run: (rgb, t, { speed, depth }, seed) =>
      scale(rgb, 1 - (depth / 100) * (0.7 * noise(seed + t * speed) + 0.3 * noise(seed + 500 + t * speed * 2.7))),
  },
  drift: {
    label: "Color drift",
    help: "The color wanders around where it is and never repeats.",
    fields: [field("degrees", "Range", [0, 180, 1], "°", 25), field("seconds", "Pace", [0.5, 30, 0.5], "s", 5)],
    run: (rgb, t, { degrees, seconds }, seed) =>
      recolor(rgb, (hue, saturation) => [hue + (noise(seed + t / seconds) - 0.5) * 2 * degrees, saturation]),
  },
  spin: {
    label: "Color wheel",
    help: "Every color moves steadily around the color wheel.",
    fields: [field("seconds", "Full turn", [2, 120, 1], "s", 30)],
    run: (rgb, t, { seconds }) => recolor(rgb, (hue, saturation) => [hue + (t / seconds) * 360, saturation]),
  },
  wash: {
    label: "Pale waves",
    help: "Color fades toward white and comes back.",
    fields: [field("seconds", "Every", [0.5, 30, 0.5], "s", 6), field("depth", "Depth", [0, 100, 1], "%", 50)],
    run: (rgb, t, { seconds, depth }) =>
      recolor(rgb, (hue, saturation) => [hue, saturation * (1 - (depth / 100) * swing(t / seconds))]),
  },
  flash: {
    label: "Lightning",
    help: "Bright flashes at random moments that fade out.",
    fields: [
      field("minute", "How often", [1, 40, 1], "/min", 10),
      field("strength", "Strength", [0, 100, 1], "%", 90),
      field("seconds", "Fade out", [0.2, 4, 0.1], "s", 0.8),
    ],
    run: (rgb, t, { minute, strength, seconds }, seed) => {
      const slot = 60 / minute;
      const now = Math.floor(t / slot);
      let light = 0;
      // The flash from the slot before can still be fading.
      for (const index of [now - 1, now]) {
        const since = t - (index + random(seed + index) * 0.7) * slot;
        if (since >= 0) light = Math.max(light, Math.exp((-3 * since) / seconds) * (0.5 + 0.5 * random(seed + index + 9999)));
      }
      const share = (light * strength) / 100;
      return rgb.map((v) => v + (1 - v) * share);
    },
  },
  sparkle: {
    label: "Glints",
    help: "Small soft glints of white.",
    fields: [field("speed", "Speed", [0.2, 6, 0.1], "/s", 1.5), field("strength", "Strength", [0, 100, 1], "%", 40)],
    run: (rgb, t, { speed, strength }, seed) => {
      const share = (noise(seed + t * speed) ** 5 * strength) / 100;
      return rgb.map((v) => v + (1 - v) * share);
    },
  },
  arrive: {
    label: "Fade in",
    help: "Starts dark and brightens once, at the beginning.",
    fields: [field("seconds", "Over", [1, 600, 1], "s", 10)],
    run: (rgb, t, { seconds }) => scale(rgb, Math.min(1, t / seconds)),
  },
} satisfies Record<string, MotionKind>;
export type MotionType = keyof typeof MOTIONS;
export type Motion = { type: MotionType; on: boolean; values: Record<string, number> };

export const ORDERS = { forward: "Forward", reverse: "Backward", pingpong: "There and back", shuffle: "Random" };
export const PATHS = { direct: "Direct", wheel: "Color wheel" };

type Common = {
  id: string;
  name: string;
  /** How far apart several lights are in the effect, as a percentage of one round. */
  spread: number;
};
export type VisualEffect = Common & {
  kind: "visual";
  stops: Stop[];
  motions: Motion[];
  order: keyof typeof ORDERS;
  path: keyof typeof PATHS;
  /** Rounds to play before holding the last color, or 0 to go on forever. */
  repeat: number;
  /** Seconds that each moment is averaged over. */
  soften: number;
};
export type CodeEffect = Common & { kind: "code"; code: string };
/** Built-in effects of one kind of controller, one after another. */
export type ListEffect = Common & { kind: "list"; modes: string; items: { effect: number; seconds: number; speed: number }[] };
export type CustomEffect = VisualEffect | CodeEffect | ListEffect;

/** The color at a moment, as red, green and blue from 0 to 1 with the brightness in them. */
export type Sampler = (t: number, i?: number, n?: number) => number[];

export const newMotion = (type: MotionType): Motion => ({
  type,
  on: true,
  values: Object.fromEntries(MOTIONS[type].fields.map(({ key, start }) => [key, start])),
});

/** Seconds in one round. Code has no rounds, so it gets a fixed window. */
export function roundOf(effect: CustomEffect) {
  if (effect.kind === "code") return 20;
  const total = (effect.kind === "list" ? effect.items : effect.stops).reduce((sum, { seconds }) => sum + seconds, 0);
  return effect.kind === "visual" && effect.order === "pingpong" ? total * 2 : total;
}

function trackOf({ stops, order, path }: VisualEffect): Sampler {
  const colors = stops.map(({ hue, saturation, brightness }) => scale(toRgb({ hue: hue % 360, saturation }), brightness / 100));
  const total = stops.reduce((sum, { seconds }) => sum + seconds, 0);

  function blend(from: number, to: number, x: number) {
    const { ease, hold } = stops[from];
    const rest = hold >= 100 ? 0 : Math.max(0, (x - hold / 100) / (1 - hold / 100));
    const share = EASES[ease].run(rest);
    if (share <= 0) return colors[from];
    if (path === "direct") return mixColors(colors[from], colors[to], Math.min(1, share));
    const [a, b] = [stops[from], stops[to]];
    const turn = ((b.hue - a.hue + 540) % 360) - 180;
    const mix = (p: number, q: number) => p + (q - p) * share;
    const hue = (((a.hue + turn * share) % 360) + 360) % 360;
    return scale(toRgb({ hue, saturation: mix(a.saturation, b.saturation) }), mix(a.brightness, b.brightness) / 100);
  }

  /** `t` runs forward through the stops once. */
  function along(t: number) {
    let index = 0;
    while (index < stops.length - 1 && t >= stops[index].seconds) t -= stops[index++].seconds;
    return blend(index, (index + 1) % stops.length, Math.min(1, t / stops[index].seconds));
  }

  if (order === "shuffle") {
    const each = total / stops.length;
    const pick = (slot: number): number => {
      const round = Math.floor(slot / stops.length);
      const ranked = stops.map((_, index) => index).sort((a, b) => random(round * 97 + a) - random(round * 97 + b));
      return ranked[slot - round * stops.length];
    };
    return (t) => {
      const slot = Math.floor(t / each);
      return blend(pick(slot), pick(slot + 1), t / each - slot);
    };
  }
  return (t) => {
    if (order === "reverse") return along(total - (t % total));
    if (order === "forward") return along(t % total);
    const place = t % (total * 2);
    return along(place < total ? place : total * 2 - place);
  };
}

/** Throws a `CodeError` when the code does not work. */
export function compile(effect: CustomEffect): Sampler {
  if (effect.kind === "list") return () => [0.7, 0.6, 1];
  const offset = (effect.spread / 100) * roundOf(effect);
  if (effect.kind === "code") {
    const run = compileCode(effect.code);
    return (t, i = 0, n = 1) => run({ t: t + (offset * i) / n, i, n });
  }
  const track = trackOf(effect);
  const motions = effect.motions.filter(({ on }) => on);
  const end = effect.repeat ? effect.repeat * roundOf(effect) - 0.001 : Infinity;
  const at = (t: number, i: number) =>
    motions.reduce(
      (rgb, { type, values }, index) => (MOTIONS[type] as MotionKind).run(rgb, t, values, index * 1000 + i * 77),
      track(Math.min(t, end)),
    );
  const { soften } = effect;
  return (t, i = 0, n = 1) => {
    t += (offset * i) / n;
    if (!soften) return at(t, i);
    const sum = [0, 0, 0];
    for (let k = 0; k < 9; k++) at(Math.max(0, t + soften * (k / 8 - 0.5)), i).forEach((v, c) => (sum[c] += v / 9));
    return sum;
  };
}

const luma = ([r, g, b]: number[]) => 0.3 * r + 0.6 * g + 0.1 * b;
/** Two changes make a flash, and more than three flashes a second can trigger seizures. */
const SHORTEST_CHANGE = 170;

/** Holds the light where it is when brightness would turn around too soon. */
export function calm(samples: number[][], ms: number) {
  let [pivot, direction, last, held] = [luma(samples[0]), 0, -SHORTEST_CHANGE, samples[0]];
  return samples.map((rgb, index) => {
    const now = index * ms;
    const move = luma(rgb) - pivot;
    if (Math.sign(move) === direction) pivot = luma(rgb);
    else if (Math.abs(move) > 0.1) {
      if (now - last < SHORTEST_CHANGE) return held;
      [pivot, direction, last] = [luma(rgb), Math.sign(move), now];
    }
    return (held = rgb);
  });
}

/** Mirrors `Frame` in player.rs. */
export type Frame = {
  light: { xy?: XY; rgb?: number[]; colors?: number[][]; brightness: number; fade?: number; effect?: number; speed?: number };
  ms: number;
};
/** What the player needs to know about a light. */
export type Target = {
  kind: "hue" | "strip" | "pc";
  brightness: number;
  speed: number;
  abilities?: { interval: number; fades: boolean };
  /** Colors the light can show at once, along its LEDs. */
  points?: number;
};
/** Until a light is measured, assume little. */
const CAREFUL = { hue: { interval: 300, fades: false }, strip: { interval: 60, fades: false }, pc: { interval: 60, fades: false } };
const STEP_MS = 50;
/** A longer frame would delay new settings and make a lost one show. */
const LONGEST_MS = 2000;

/** The middle of the slider plays the times as written, the ends are 4 times slower and faster. */
export const paceOf = (speed: number) => 4 ** ((speed - 127) / 127);

/**
 * Looks for the next `ms` milliseconds, starting at the effect's second `from`.
 * Strips get every small step. A Hue bulb fades by itself, so it gets fewer, longer ones and stays smooth.
 */
export function toFrames(effect: CustomEffect, sampler: Sampler, light: Target, from: number, ms: number, i = 0, n = 1) {
  const pace = paceOf(light.speed);
  if (effect.kind === "list") return listFrames(effect, light, from, ms, pace);
  const { interval, fades } = light.abilities ?? CAREFUL[light.kind];
  const step = light.kind === "hue" ? (fades ? STEP_MS : interval) : interval;
  const points = light.points ?? 1;
  // Each LED counts as a light of its own, so the offset between lights also runs along the LEDs.
  const track = (point: number) =>
    calm(
      Array.from({ length: Math.ceil(ms / step) }, (_, k) => sampler(from + (k * step * pace) / 1000, i * points + point, n * points)),
      step,
    );
  const samples = track(0);
  const frames: Frame[] = [];
  const colorOf = ({ colors, rgb, xy }: Frame["light"]) => String(colors ?? rgb ?? xy);
  let last = "";
  const push = (look: Frame["light"], time: number) => {
    const previous = frames.at(-1);
    const color = colorOf(look);
    const same = previous && previous.ms + time <= LONGEST_MS && last === color;
    last = color;
    if (same && previous.light.brightness === look.brightness) previous.ms += time;
    else frames.push({ light: look, ms: time });
  };
  const forBulb = (rgb: number[], fade?: number): Frame["light"] => {
    const level = Math.max(...rgb);
    return {
      xy: rgbToXy(level > 0.004 ? rgb.map((v) => (v / level) * 255) : [255, 255, 255]),
      brightness: Math.min(254, Math.max(1, Math.round(light.brightness * level))),
      ...(fade !== undefined && { fade }),
    };
  };

  if (light.kind !== "hue") {
    // LEDs look too bright at low levels, so dim them on a curve.
    const forLeds = (rgb: number[]) => {
      const level = Math.max(...rgb) ** 0.6 * 255;
      return rgb.map((v) => Math.round(v * level));
    };
    const tracks = [samples, ...Array.from({ length: points - 1 }, (_, k) => track(k + 1))];
    samples.forEach((rgb, k) => {
      const color = points > 1 ? { colors: tracks.map((all) => forLeds(all[k])) } : { rgb: forLeds(rgb) };
      push({ ...color, brightness: light.brightness }, step);
    });
    return frames;
  }
  if (!fades) {
    for (const rgb of samples) push(forBulb(rgb), step);
    return frames;
  }
  const jump = (a: number[], b: number[]) => a.some((v, c) => Math.abs(v - b[c]) > 0.3);
  const most = Math.round(interval / STEP_MS);
  for (let k = 0; k < samples.length; ) {
    if (k > 0 && jump(samples[k - 1], samples[k])) {
      push(forBulb(samples[k++], 0), STEP_MS);
      continue;
    }
    let count = 1;
    while (count < most && k + count < samples.length && !jump(samples[k + count - 1], samples[k + count])) count++;
    k += count;
    push(forBulb(samples[k - 1], Math.max(1, Math.round((count * STEP_MS) / 100))), count * STEP_MS);
  }
  return frames;
}

function listFrames({ items }: ListEffect, { brightness }: Target, from: number, ms: number, pace: number) {
  const total = items.reduce((sum, { seconds }) => sum + seconds, 0);
  // The Speed slider also changes the movement itself, though less than how long each part lasts.
  const moving = (speed: number) => Math.min(254, Math.max(1, Math.round(speed * 2.54 * Math.sqrt(pace))));
  const frames: Frame[] = [];
  let place = from % total;
  let index = 0;
  while (place >= items[index].seconds) place -= items[index++].seconds;
  // Always whole items, because sending the same mode twice makes its pattern jump.
  for (let left = ms; left > 0; index = (index + 1) % items.length, place = 0) {
    const { effect, speed, seconds } = items[index];
    const time = Math.round(((seconds - place) * 1000) / pace);
    if (time < 100) continue;
    frames.push({ light: { effect, speed: moving(speed), brightness }, ms: time });
    left -= time;
  }
  return frames;
}
