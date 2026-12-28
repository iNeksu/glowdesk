import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useSyncExternalStore } from "react";
import { fromXy, mirekToRgb, toRgbBytes, toXy, type XY } from "./color.ts";
import { findCustom } from "./custom.ts";
import { compile, paceOf, toFrames, type Frame } from "./engine.ts";
import { followOptions, setShown, type MusicLook, type ScreenLook } from "./follow.ts";
import { load, save } from "./storage.ts";

/** `pc` is a part of this computer or something plugged into it. */
export type Kind = "hue" | "strip" | "pc";
export type Mode = "white" | "color" | "effect" | "music" | "screen";

export type Light = {
  id: string;
  kind: Kind;
  name: string;
  /** `retrying` lasts until the light answers. `unpaired` and `unsupported` need the user. */
  status: "connecting" | "retrying" | "ready" | "unpaired" | "unsupported";
  /** Tries since the light last answered. */
  tries: number;
  /** When the next try starts, or 0 while one is under way. */
  retryAt: number;
  on: boolean;
  /** 1 to 254. */
  brightness: number;
  mode: Mode;
  mirek: number;
  hue: number;
  saturation: number;
  effect: number;
  /** The effect from custom.ts that plays instead of `effect`, or empty. */
  custom: string;
  speed: number;
  /** How it follows the music or the screen. Missing until the user changes something there. */
  music?: MusicLook;
  screen?: ScreenLook;
  mirekRange: [number, number];
  /** Names the list of effects in effects.ts. */
  modes: string;
  effects: number[];
  /** Colors it can show at once, along its LEDs. */
  points?: number;
  /** LEDs on each connector of a motherboard, or zones on SteelSeries gear. */
  leds?: number;
  /** What `leds` counts, or empty when there is nothing to count. */
  counts?: "leds" | "zones" | "";
  /** Mirrors `Abilities` in main.rs. Missing until the light has been checked. */
  abilities?: { interval: number; fades: boolean };
  /** The `CHECK_VERSION` that measured `abilities`. */
  checkVersion?: number;
  checking: boolean;
};

export type Look = Partial<
  Pick<Light, "on" | "brightness" | "mode" | "mirek" | "hue" | "saturation" | "effect" | "custom" | "speed" | "music" | "screen">
>;

/** Mirrors `Update` in main.rs. */
type Update = {
  on?: boolean;
  brightness?: number;
  mirek?: number;
  xy?: XY;
  rgb?: number[];
  effect?: number;
  speed?: number;
};

type Connected = {
  name: string | null;
  light: Update;
  mirek_range: [number, number];
  modes: string;
  effects: number[];
  points: number;
  counts: Light["counts"];
};

const IDLE = { status: "connecting", tries: 0, retryAt: 0, checking: false } as const;
const RETRY_MS = 5000;
/** Raise it to measure every light again after the check in Rust changes. */
const CHECK_VERSION = 2;
/** How much of an effect is sent at a time. The player asks for more when 4 seconds are left. */
const CHUNK_MS = 8000;

// Strips never report their state, so the last known one is kept between runs.
let lights = load<Light[]>("lights", []).map((light): Light => ({
  ...light,
  custom: light.custom ?? "",
  ...IDLE,
  // Asking a computer part is instant, and its answer can change with a new version.
  abilities: light.checkVersion === CHECK_VERSION && light.kind !== "pc" ? light.abilities : undefined,
}));
const listeners = new Set<() => void>();

function store(next: Light[]) {
  lights = next;
  save("lights", next);
  listeners.forEach((notify) => notify());
}

export const all = () => lights;
export const find = (id: string) => lights.find((light) => light.id === id);

const patch = (id: string, changes: Partial<Light>) =>
  store(lights.map((light) => (light.id === id ? { ...light, ...changes } : light)));

export function onLights(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

export const useLights = () => useSyncExternalStore(onLights, all);

function fromBulb({ on, brightness, mirek, xy, effect, speed }: Update): Look {
  const look: Look = {};
  if (on !== undefined) look.on = on;
  // While an effect runs, the bulb reports every flicker as a new color and brightness.
  if (effect) return { ...look, mode: "effect", effect, custom: "", ...(speed && { speed }) };
  if (brightness !== undefined) look.brightness = brightness;
  if (mirek !== undefined) return { ...look, mode: "white", mirek };
  if (xy) return { ...look, mode: "color", ...fromXy(xy) };
  return look;
}

const playsCustom = (light: Light) =>
  light.on && light.mode === "effect" && !!findCustom(light.custom, light.modes);

const follows = ({ on, mode }: Light) => on && (mode === "music" || mode === "screen");
/** Glowdesk itself keeps changing the light. */
const driven = (light: Light) => playsCustom(light) || follows(light);

export async function start() {
  await listen<{ id: string; light: Update }>("light", ({ payload: { id, light } }) => {
    // The bulb echoes our own writes late, which would drag a slider backwards.
    if (checks.has(id) || Date.now() - (touched.get(id) ?? 0) < 1000) return;
    const current = find(id);
    if (!current || !driven(current)) patch(id, fromBulb(light));
    // Every step of a custom effect comes back as a change, so only switching off counts.
    else if (light.on === false) change(id, { on: false });
  });
  await listen<string>("disconnected", ({ payload: id }) => {
    if (find(id)?.status !== "ready") return;
    patch(id, { status: "retrying", tries: 0, retryAt: 0 });
    connect(id);
  });
  await listen<string>("refill", ({ payload: id }) => {
    if (!pending.has(id)) pending.set(id, "more");
    flush(id);
  });
  await listen<Parameters<typeof setShown>[0]>("following", ({ payload }) => setShown(payload));
  const paired = await invoke<{ id: string; name: string }[]>("paired").catch(() => []);
  for (const bulb of paired) if (!find(bulb.id)) add({ ...bulb, kind: "hue" });
  lights.forEach((light) => connect(light.id));
  await findPcLights();
}

/** Adds what this computer has and returns how many were new. `again` brings back the removed ones. */
export async function findPcLights(again = false) {
  if (again) save("hidden", []);
  const hidden = load<string[]>("hidden", []);
  const found = await invoke<{ id: string; name: string }[]>("pc_lights").catch(() => []);
  const fresh = found.filter(({ id }) => !find(id) && !hidden.includes(id));
  for (const part of fresh) add({ ...part, kind: "pc" });
  return fresh.length;
}

export function add({ id, kind, name }: Pick<Light, "id" | "kind" | "name">) {
  if (!find(id)) {
    const look = { on: false, brightness: 254, mode: "white" as const, mirek: 300, hue: 30, saturation: 80 };
    const light: Light = {
      ...{ id, kind, name, ...IDLE, ...look },
      ...{ effect: 0, custom: "", speed: 127, mirekRange: [153, 500], modes: "", effects: [] },
    };
    store([...lights, light]);
  } else patch(id, IDLE);
  connect(id);
}

const connecting = new Set<string>();
const waiting = new Map<string, () => void>();

/** Skips the rest of the pause before the next try. */
export const retryNow = (id: string) => waiting.get(id)?.();

/** Keeps trying until the light answers, refuses this computer or is removed. */
async function connect(id: string) {
  if (connecting.has(id)) return;
  connecting.add(id);
  let tries = 0;
  try {
    for (let light = find(id); light; light = find(id)) {
      try {
        const connected = await invoke<Connected | null>("connect", { id, kind: light.kind });
        if (!connected) return patch(id, { status: light.kind === "hue" ? "unpaired" : "unsupported" });
        // Some strips need the whole look before a single change makes sense to them.
        if (light.kind !== "hue") unprimed.add(id);
        const resume = driven(light) && connected.light.on !== false;
        const { brightness, mode, custom } = light;
        patch(id, {
          ...(resume ? { brightness } : fromBulb(connected.light)),
          name: connected.name ?? light.name,
          mirekRange: connected.mirek_range,
          modes: connected.modes,
          effects: connected.effects,
          points: connected.points,
          counts: connected.counts,
          ...{ ...IDLE, status: "ready" },
        });
        playing.delete(id);
        if (light.leds) await invoke("set_leds", { id, leds: light.leds });
        if (resume) change(id, { mode, custom });
        // These forget their color when the computer restarts.
        else if (light.kind === "pc" && light.on) change(id, {});
        else check(id);
        return;
      } catch {
        // Windows can leave out a paired bulb for some 15 seconds after the computer wakes up or
        // Glowdesk restarts, so a bulb it does not list is no reason to ask for pairing.
        patch(id, { status: "retrying", tries: ++tries, retryAt: Date.now() + RETRY_MS });
        await new Promise<void>((resolve) => {
          waiting.set(id, resolve);
          setTimeout(resolve, RETRY_MS);
        });
        waiting.delete(id);
        if (find(id)) patch(id, { retryAt: 0 });
      }
    }
  } finally {
    connecting.delete(id);
  }
}

export async function remove({ id, kind }: Light) {
  await invoke("remove", { id, kind });
  playing.delete(id);
  checked.delete(id);
  if (kind === "pc") save("hidden", [...load<string[]>("hidden", []), id]);
  store(lights.filter((light) => light.id !== id));
}

/** Tells a motherboard how many LEDs its connectors have, or SteelSeries gear how many zones. */
export async function setLeds(id: string, leds: number) {
  patch(id, { leds });
  await invoke("set_leds", { id, leds });
  if (find(id)?.on) await change(id, {});
}

export async function rename({ id, kind }: Light, name: string) {
  if (kind === "hue") await invoke("rename_bulb", { id, name });
  patch(id, { name });
}

function command(before: Light, look: Look): Update {
  const after = { ...before, ...look };
  const update: Update = {};
  if (look.on !== undefined) update.on = look.on;
  if (look.brightness !== undefined) update.brightness = look.brightness;
  if (look.speed !== undefined && after.mode === "effect") update.speed = look.speed;
  if (!["mode", "mirek", "hue", "saturation", "effect"].some((key) => key in look)) return update;

  // Undefined fields cancel an older color that is still waiting to be sent.
  Object.assign(update, { mirek: undefined, xy: undefined, rgb: undefined, effect: undefined });
  // An effect leaves the bulb at whatever brightness its last flicker had.
  if (before.mode !== "white" && before.mode !== "color") update.brightness = after.brightness;
  if (after.mode === "effect") return { ...update, effect: after.effect, speed: after.speed };
  if (before.kind === "hue") {
    if (after.mode === "white") update.mirek = after.mirek;
    else update.xy = toXy(after);
  } else {
    update.rgb = after.mode === "white" ? mirekToRgb(after.mirek) : toRgbBytes(after);
  }
  return update;
}

const unprimed = new Set<string>();
const touched = new Map<string, number>();
/** A change, a custom effect to start over from where it is, or more of the one that plays. */
const pending = new Map<string, { update: Update } | "play" | "more" | "follow">();
const sending = new Set<string>();

/** Shows the change at once and sends it, skipping values that a newer one replaced. */
export async function change(id: string, look: Look) {
  const light = find(id);
  if (light?.status !== "ready") return;
  if (look.effect !== undefined && look.custom === undefined) look = { ...look, custom: "" };
  // A scene can name an effect that was deleted since.
  if (look.custom && !findCustom(look.custom, light.modes)) {
    const { mode, effect, custom, ...rest } = look;
    look = rest;
  }
  if (!light.on && look.on === undefined) look = { ...look, on: true };
  if (look.on !== false && unprimed.delete(id)) {
    const { brightness, mode, mirek, hue, saturation, effect, custom, speed } = light;
    look = { brightness, mode, mirek, hue, saturation, effect, custom, speed, ...look };
  }
  touched.set(id, Date.now());
  const after = { ...light, ...look };
  if (playsCustom(after)) pending.set(id, "play");
  else if (follows(after)) {
    playing.delete(id);
    pending.set(id, "follow");
  } else {
    playing.delete(id);
    const last = pending.get(id);
    pending.set(id, { update: { ...(typeof last === "object" && last.update), ...command(light, look) } });
  }
  patch(id, look);
  await flush(id);
}

type Playing = { custom: string; since: number; from: number; until: number; pace: number };
const playing = new Map<string, Playing>();
const place = ({ since, from, until, pace }: Playing) =>
  Math.min(until, from + ((performance.now() - since) / 1000) * pace);

/** Lights that play the same effect, which share it out between them. */
const partners = (light: Light) => lights.filter((other) => playsCustom(other) && other.custom === light.custom);

/** The second of its custom effect that a light is at, and its number among the lights that play it. */
export function placeOf(light: Light) {
  const now = playing.get(light.id);
  const together = partners(light);
  return {
    t: now ? place(now) : 0,
    i: Math.max(0, together.findIndex(({ id }) => id === light.id)),
    n: Math.max(1, together.length),
  };
}

function nextFrames(light: Light, append: boolean): Frame[] | undefined {
  const effect = findCustom(light.custom, light.modes);
  const now = playing.get(light.id);
  if (!effect || !playsCustom(light) || (append && now?.custom !== light.custom)) return undefined;
  const pace = paceOf(light.speed);
  const together = partners(light);
  // Keep the place after a change of speed or brightness, and join lights that already play this.
  const same = [now, ...together.map(({ id }) => playing.get(id))].find((other) => other?.custom === light.custom);
  const from = append ? now!.until : same ? place(same) : 0;
  const index = together.findIndex(({ id }) => id === light.id);
  const frames = toFrames(effect, compile(effect), light, from, CHUNK_MS, index, together.length);
  const until = from + (frames.reduce((sum, { ms }) => sum + ms, 0) / 1000) * pace;
  playing.set(light.id, append ? { ...now!, until } : { custom: light.custom, since: performance.now(), from, until, pace });
  return frames;
}

async function flush(id: string) {
  if (sending.has(id)) return;
  sending.add(id);
  try {
    // Lets a change of several lights reach all of them before an effect is spread over them.
    await checks.get(id);
    for (let next = pending.get(id); next; next = pending.get(id)) {
      pending.delete(id);
      if (typeof next === "object") await invoke("set_light", { id, ...next });
      else if (next === "follow") await invoke("follow", { id, options: followOptions(find(id)!) });
      else {
        const append = next === "more";
        const frames = nextFrames(find(id)!, append);
        if (frames) await invoke("play", { id, frames, append });
      }
      if (next !== "more") touched.set(id, Date.now());
    }
  } catch {
    pending.delete(id);
    if (find(id)) patch(id, { status: "retrying", tries: 0, retryAt: 0 });
    connect(id);
  } finally {
    sending.delete(id);
  }
  check(id);
}

const checks = new Map<string, Promise<void>>();
const checked = new Set<string>();

/** Measures a new light once, the first time it is on. Changes made meanwhile wait until the end. */
export function check(id: string, again = false) {
  const light = find(id);
  if (!light?.on || light.status !== "ready" || checks.has(id) || (!again && (light.abilities || checked.has(id)))) return;
  checked.add(id);
  patch(id, { checking: true });
  const run = invoke<Light["abilities"]>("check", { id, brightness: light.brightness })
    // Effects still play with careful settings if the check fails.
    .then((abilities) => abilities && patch(id, { abilities, checkVersion: CHECK_VERSION }), () => {})
    .then(() => {
      checks.delete(id);
      touched.set(id, Date.now());
      if (!find(id)) return;
      patch(id, { checking: false });
      if (driven(find(id)!)) change(id, {});
    });
  checks.set(id, run);
}
