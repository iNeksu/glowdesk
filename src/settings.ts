import { useSyncExternalStore } from "react";
import { load, save } from "./storage.ts";
import type { Appearance } from "./theme.ts";

/** What claps or the start of Glowdesk can do. */
export const ACTIONS = {
  none: "Nothing",
  toggle: "Switch on or off",
  on: "Turn on",
  off: "Turn off",
  brighter: "Make it brighter",
  dimmer: "Make it dimmer",
  next: "Go to the next scene",
  nextEffect: "Go to the next effect",
  random: "Pick a random color",
  music: "Follow the music",
  screen: "Follow the screen",
};
/** Hue and saturation, or a white in mirek. */
export const COLORS = {
  ...{ Red: [0, 100], Orange: [25, 100], Yellow: [48, 95], Green: [125, 90], Cyan: [185, 90], Blue: [225, 95] },
  ...{ Purple: [275, 85], Pink: [325, 75], "Warm white": [400], "Cool white": [200] },
} as Record<string, number[]>;
export const LEVELS = [10, 25, 50, 75, 100];

/** The part after the colon is the id of a scene or an effect, a name from COLORS or a percentage. */
export type Action = keyof typeof ACTIONS | `${"scene" | "effect" | "color" | "level"}:${string}`;
/** Something that happens by itself. */
export type Rule = {
  id: string;
  on: boolean;
  /** At a time, when Windows is locked or unlocked, or when a program opens or closes. */
  when: "time" | "lock" | "unlock" | "open" | "close";
  /** Like "07:00". */
  at: string;
  /** 0 is Sunday. */
  days: number[];
  /** The file name of the program. */
  app: string;
  /** `back` brings back the lights from before the lock or the program. */
  action: Action | "back";
  /** "all", "lit" for the ones that are on, or the id of one light. */
  lights: string;
  /** How long the change takes. 0 is at once. */
  minutes: number;
};
/** `lights` is "all" or the id of one light. */
export type ClapStep = { action: Action; lights: string };
/** What 1, 2, 3 and 4 claps do. */
export type ClapSet = { id: string; name: string; steps: ClapStep[] };

const steps = (...actions: Action[]): ClapStep[] => actions.map((action) => ({ action, lights: "all" }));
// One clap does nothing in all of them, because a dropped cup sounds the same.
export const CLAP_SETS: ClapSet[] = [
  { id: "switch", name: "Light switch", steps: steps("none", "toggle", "none", "none") },
  { id: "scenes", name: "Scenes", steps: steps("none", "toggle", "next", "none") },
  { id: "effects", name: "Effects", steps: steps("none", "toggle", "nextEffect", "random") },
  { id: "brightness", name: "Brightness", steps: steps("none", "toggle", "brighter", "dimmer") },
  { id: "work", name: "Work and rest", steps: steps("none", "scene:concentrate", "scene:relax", "off") },
  { id: "evening", name: "Evening", steps: steps("none", "scene:dimmed", "scene:nightlight", "off") },
  { id: "party", name: "Party", steps: steps("none", "nextEffect", "random", "toggle") },
];

export type Settings = Appearance & {
  /** Percent. */
  size: number;
  showScenes: boolean;
  /** Rust reads the next three from the saved file. */
  startHidden: boolean;
  closeQuits: boolean;
  offOnQuit: boolean;
  onStart: Action;
  updates: boolean;
  claps: boolean;
  /** The id of a microphone, or empty for the one Windows uses. */
  microphone: string;
  /** 0 to 100. */
  sensitivity: number;
  /** The longest pause between claps that belong together, in milliseconds. */
  clapGap: number;
  clapSteps: ClapStep[];
  /** The sets that the user saved. */
  clapSets: ClapSet[];
  /** Listen only between these times, written as "18:00". */
  clapHours: { on: boolean; from: string; to: string };
  rules: Rule[];
};

export const DEFAULTS: Settings = {
  ...{ theme: "dark", accent: "light", glow: 60, motion: "full", size: 100, showScenes: true },
  ...{ startHidden: false, closeQuits: false, offOnQuit: false, onStart: "none", updates: true },
  ...{ claps: false, microphone: "", sensitivity: 50, clapGap: 550, clapSteps: CLAP_SETS[1].steps, clapSets: [] },
  clapHours: { on: false, from: "17:00", to: "23:00" },
  rules: [],
};

type Earlier = { oneClap?: Action; twoClaps?: Action; threeClaps?: Action };
/** Fills in what is missing. Earlier versions kept the claps in three separate settings. */
export function readSettings({ oneClap, twoClaps, threeClaps, ...saved }: Partial<Settings> & Earlier): Settings {
  const clapSteps = twoClaps && steps(oneClap ?? "none", twoClaps, threeClaps ?? "none", "none");
  return { ...DEFAULTS, ...(clapSteps && { clapSteps }), ...saved };
}

/** Whether a time like "18:30" is in the hours. They can go past midnight. */
export const inHours = ({ on, from, to }: Settings["clapHours"], now: string) =>
  !on || (from <= to ? now >= from && now < to : now >= from || now < to);

let settings = readSettings(load("settings", {}));
const listeners = new Set<() => void>();

export const getSettings = () => settings;

export function changeSettings(changes: Partial<Settings>) {
  settings = { ...settings, ...changes };
  save("settings", settings);
  listeners.forEach((notify) => notify());
}

export function onSettings(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

export const useSettings = () => useSyncExternalStore(onSettings, getSettings);
