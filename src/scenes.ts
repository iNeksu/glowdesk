import {
  Armchair,
  BookOpen,
  Building2,
  Flower2,
  Moon,
  MountainSnow,
  Palmtree,
  Sun,
  SunDim,
  Sunset,
  Target,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useSyncExternalStore } from "react";
import { MUSIC, SCREEN } from "./follow.ts";
import type { Light, Look } from "./lights.ts";
import { colorsOfLook } from "./live.ts";
import { load, save } from "./storage.ts";

export type Scene = {
  id: string;
  name: string;
  icon?: LucideIcon;
  /** Built-in scenes spread these over the lights. */
  looks?: Look[];
  /** Saved scenes remember each light. */
  byLight?: Record<string, Look>;
  /** The light that a scene was saved for. Without it, the scene is for all lights. */
  light?: string;
};

const white = (mirek: number, percent: number): Look => ({ mode: "white", mirek, brightness: level(percent) });
const color = (hue: number, saturation: number, percent: number): Look => ({
  ...{ mode: "color", hue, saturation },
  brightness: level(percent),
});
const level = (percent: number) => Math.round(percent * 2.54);

export const BUILT_IN: Scene[] = [
  { id: "relax", icon: Armchair, name: "Relax", looks: [white(447, 56)] },
  { id: "read", icon: BookOpen, name: "Read", looks: [white(346, 100)] },
  { id: "concentrate", icon: Target, name: "Concentrate", looks: [white(233, 100)] },
  { id: "energize", icon: Zap, name: "Energize", looks: [white(156, 100)] },
  { id: "bright", icon: Sun, name: "Bright", looks: [white(367, 100)] },
  { id: "dimmed", icon: SunDim, name: "Dimmed", looks: [white(367, 30)] },
  { id: "nightlight", icon: Moon, name: "Nightlight", looks: [color(28, 88, 1)] },
  { id: "savanna", icon: Sunset, name: "Savanna sunset", looks: [color(24, 90, 80), color(8, 85, 70), color(40, 80, 80)] },
  { id: "tropical", icon: Palmtree, name: "Tropical twilight", looks: [color(285, 60, 60), color(18, 80, 65), color(330, 65, 55)] },
  { id: "aurora", icon: MountainSnow, name: "Arctic aurora", looks: [color(165, 75, 60), color(205, 80, 60), color(140, 65, 55)] },
  { id: "blossom", icon: Flower2, name: "Spring blossom", looks: [color(335, 45, 80), color(350, 30, 85), color(100, 30, 75)] },
  { id: "tokyo", icon: Building2, name: "Tokyo", looks: [color(300, 85, 70), color(225, 90, 70), color(190, 85, 65)] },
];

/** What a scene sets on each light. Lights that a saved scene does not know are left out. */
export function looksFor({ looks, byLight }: Scene, lights: Light[]): [Light, Look][] {
  return lights.flatMap((light, index): [Light, Look][] => {
    const look = byLight ? byLight[light.id] : looks![index % looks!.length];
    if (!look) return [];
    const [min, max] = light.mirekRange;
    const mirek = look.mirek && { mirek: Math.min(max, Math.max(min, look.mirek)) };
    return [[light, { on: true, ...look, ...mirek }]];
  });
}

export function isActive(scene: Scene, lights: Light[]) {
  const looks = looksFor(scene, lights);
  return (
    looks.length > 0 &&
    looks.every(([light, look]) =>
      Object.entries(look).every(([key, value]) => {
        const current = light[key as keyof Look];
        // A color comes back from the bulb rounded, so it can be a step off.
        if (typeof value === "number") return Math.abs((current as number) - value) <= 2;
        return typeof value === "object" ? JSON.stringify(current) === JSON.stringify(value) : current === value;
      }),
    )
  );
}

export function capture(lights: Light[]): Record<string, Look> {
  return Object.fromEntries(
    lights.map(({ id, on, brightness, mode, mirek, hue, saturation, effect, custom, speed, music, screen }): [string, Look] => {
      if (!on) return [id, { on }];
      if (mode === "white") return [id, { on, brightness, mode, mirek }];
      if (mode === "color") return [id, { on, brightness, mode, hue, saturation }];
      if (mode === "music") return [id, { on, brightness, mode, hue, saturation, music: music ?? MUSIC }];
      if (mode === "screen") return [id, { on, brightness, mode, screen: screen ?? SCREEN }];
      return [id, { on, brightness, mode, effect, custom, speed }];
    }),
  );
}

type Stored = { saved: Scene[]; hidden: string[] };
let stored: Stored = { saved: load("scenes", []), hidden: load("hiddenScenes", []) };
const join = ({ saved, hidden }: Stored) => [...saved, ...BUILT_IN.filter(({ id }) => !hidden.includes(id))];
let scenes = join(stored);
const listeners = new Set<() => void>();

/** The user's scenes, then the built-in ones that are not deleted. */
export const getScenes = () => scenes;

function store(changes: Partial<Stored>) {
  stored = { ...stored, ...changes };
  scenes = join(stored);
  save("scenes", stored.saved);
  save("hiddenScenes", stored.hidden);
  listeners.forEach((notify) => notify());
}

export const addScene = (scene: Scene) => store({ saved: [scene, ...stored.saved] });

/** The saved scene with this name, for the same light or for all of them. */
export const savedAs = (name: string, light?: string) =>
  stored.saved.find((scene) => scene.name.toLowerCase() === name.toLowerCase() && scene.light === light);

/** Gives a saved scene new looks. Claps and automations that use it keep working. Returns a way back. */
export function replaceScene({ id }: Scene, byLight: Scene["byLight"]) {
  const before = stored.saved;
  store({ saved: before.map((scene) => (scene.id === id ? { ...scene, byLight } : scene)) });
  return () => store({ saved: before });
}

/** Returns a function that brings the scene back. */
export function removeScene({ id }: Scene) {
  const at = stored.saved.findIndex((scene) => scene.id === id);
  if (at < 0) {
    store({ hidden: [...stored.hidden, id] });
    return () => store({ hidden: stored.hidden.filter((other) => other !== id) });
  }
  const scene = stored.saved[at];
  store({ saved: stored.saved.filter((other) => other !== scene) });
  return () => store({ saved: stored.saved.toSpliced(at, 0, scene) });
}

export const hiddenCount = () => BUILT_IN.filter(({ id }) => stored.hidden.includes(id)).length;
export const bringBack = () => store({ hidden: [] });

/** The scenes for one light, or for all of them without an id. An `only` light gets both. */
export const scenesOf = (id?: string, only = false) =>
  scenes.filter(({ looks, light }) => looks || light === id || (only && !light));

export function onScenes(notify: () => void) {
  listeners.add(notify);
  return () => void listeners.delete(notify);
}

export const useScenes = () => useSyncExternalStore(onScenes, getScenes);

/** The colors of a scene, at least two so that they make a gradient. */
export function tintsOf({ looks, byLight }: Scene) {
  const shown = looks ?? Object.values(byLight!).filter((look) => look.on);
  const tints = (shown.length ? shown : [{ mode: "color", hue: 220, saturation: 15 } as const]).flatMap(colorsOfLook);
  return [tints[0], ...tints];
}

export const artOfScene = (scene: Scene) => `linear-gradient(115deg, ${tintsOf(scene).join(", ")})`;
