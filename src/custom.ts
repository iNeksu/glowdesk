import { useSyncExternalStore } from "react";
import { compileCode } from "./code.ts";
import { EASES, MOTIONS, newMotion, ORDERS, PATHS, type CustomEffect, type Ease, type Motion, type MotionType, type Stop } from "./engine.ts";
import { GALLERY } from "./gallery.ts";
import { load, save } from "./storage.ts";

export const MAX_STOPS = 24;
export const MAX_ITEMS = 20;
export const MAX_NAME = 24;
export const MAX_CODE = 4000;

const number = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const oneOf = <T extends string>(value: unknown, options: Record<T, unknown>, fallback: T) =>
  typeof value === "string" && Object.hasOwn(options, value) ? (value as T) : fallback;
const rows = (value: unknown, most: number): any[] =>
  Array.isArray(value) ? value.filter((row) => row && typeof row === "object").slice(0, most) : [];

/** Makes an effect from a file or another person safe to play. Returns nothing if it makes no sense. */
export function readEffect(raw: any): CustomEffect | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const name = String(raw.name ?? "").trim().slice(0, MAX_NAME) || "Untitled";
  const base = { id: String(raw.id || crypto.randomUUID()), name, spread: number(raw.spread, 0, 100, 0) };

  if (raw.kind === "code") {
    const code = String(raw.code).slice(0, MAX_CODE);
    try {
      compileCode(code);
    } catch {
      return undefined;
    }
    return { ...base, kind: "code", code };
  }
  if (raw.kind === "list") {
    const items = rows(raw.items, MAX_ITEMS).map(({ effect, seconds, speed }) => ({
      effect: Math.round(number(effect, 1, 255, 1)),
      seconds: number(seconds, 4, 600, 15),
      speed: number(speed, 1, 100, 50),
    }));
    return items.length ? { ...base, kind: "list", modes: String(raw.modes), items } : undefined;
  }

  // Glowdesk 0.1 kept `steps` with brightness up to 254 and one `fade` for all of them.
  const old = Array.isArray(raw.steps);
  const stops = rows(old ? raw.steps : raw.stops, MAX_STOPS).map((stop): Stop => ({
    hue: number(stop.hue, 0, 360, 0),
    saturation: number(stop.saturation, 0, 100, 100),
    brightness: old ? number(stop.brightness / 2.54, 0, 100, 100) : number(stop.brightness, 0, 100, 100),
    seconds: number(stop.seconds, 0.2, 600, 2),
    hold: number(stop.hold, 0, 100, 0),
    ease: old && !raw.fade ? "jump" : oneOf<Ease>(stop.ease, EASES, "smooth"),
  }));
  if (!stops.length) return undefined;
  const motions = rows(raw.motions, 20).flatMap(({ type, on, values }): Motion[] => {
    if (typeof type !== "string" || !Object.hasOwn(MOTIONS, type)) return [];
    const start = newMotion(type as MotionType);
    for (const { key, min, max } of MOTIONS[type as MotionType].fields)
      start.values[key] = number(values?.[key], min, max, start.values[key]);
    return [{ ...start, on: on !== false }];
  });
  return {
    ...{ ...base, kind: "visual", stops, motions },
    order: oneOf(raw.order, ORDERS, "forward"),
    path: oneOf(raw.path, PATHS, "direct"),
    repeat: Math.round(number(raw.repeat, 0, 50, 0)),
    soften: number(raw.soften, 0, 5, 0),
  };
}

/** The effect open in the editor plays under this id until it is saved. */
export const DRAFT = "draft";
let draft: CustomEffect | undefined;
export const setDraft = (effect: CustomEffect) => (draft = { ...effect, id: DRAFT });

let own = load<unknown[]>("effects", []).flatMap((raw) => readEffect(raw) ?? []);
const listeners = new Set<() => void>();

export const getOwn = () => own;

/** The user's effect with this name, apart from the one with `id`. */
export const sameName = (name: string, id?: string) =>
  own.find((effect) => effect.id !== id && effect.name.toLowerCase() === name.trim().toLowerCase());

export function storeOwn(effects: CustomEffect[]) {
  own = effects;
  save("effects", own);
  listeners.forEach((notify) => notify());
}

const onOwn = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};
export const useOwn = () => useSyncExternalStore(onOwn, getOwn);

/** The ids of effects that the user marked with a star. */
let favorites = load<string[]>("favorites", []);
export function toggleFavorite(id: string) {
  favorites = favorites.includes(id) ? favorites.filter((other) => other !== id) : [...favorites, id];
  save("favorites", favorites);
  listeners.forEach((notify) => notify());
}
export const useFavorites = () => useSyncExternalStore(onOwn, () => favorites);

/** The effect with this id. Effects made of built-in modes only suit lights that have the same ones. */
export function findCustom(id: string, modes?: string) {
  const effect = id === DRAFT ? draft : [...own, ...GALLERY].find((effect) => effect.id === id);
  return modes !== undefined && effect?.kind === "list" && effect.modes !== modes ? undefined : effect;
}
