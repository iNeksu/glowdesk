import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useSyncExternalStore } from "react";
import { act, namedScenes, playScene, setAll } from "./actions.ts";
import { all, change, onLights } from "./lights.ts";
import { artOfScene, getScenes, onScenes } from "./scenes.ts";
import { checkTimes, onSeen, toWatch, type Seen } from "./rules.ts";
import { changeSettings, getSettings, inHours, onSettings, type Settings } from "./settings.ts";
import { applyAppearance } from "./theme.ts";
import { accentOf, colorsNow, gradient, softColors } from "./live.ts";
import { toast } from "./ui.tsx";

export type Release = { version: string; notes: string };
/** What the tray menu shows. */
export type TrayState = {
  look: Pick<Settings, "theme" | "accent" | "glow" | "motion" | "size">;
  lights: { id: string; name: string; kind: "hue" | "strip" | "pc"; ready: boolean; on: boolean; brightness: number; tint: string; art: string }[];
  scenes: { id: string; name: string; art: string }[];
};
/** What the tray menu asks for. */
export type TrayRequest =
  | { type: "hello" }
  | { type: "all"; on: boolean }
  | { type: "brightness"; brightness: number }
  | { type: "light"; id: string; on: boolean }
  | { type: "scene"; id: string }
  | { type: "settings" };

function trayState(): TrayState {
  const { theme, accent, glow, motion, size } = getSettings();
  return {
    look: { theme, accent, glow, motion, size },
    lights: all().map((light) => {
      const colors = colorsNow(light);
      return {
        ...{ id: light.id, name: light.name, kind: light.kind, brightness: light.brightness },
        ...{ tint: accentOf(colors), art: gradient(softColors(colors) ?? colors) },
        ...{ ready: light.status === "ready", on: light.status === "ready" && light.on },
      };
    }),
    scenes: namedScenes().map((scene) => ({ id: scene.id, name: scene.name, art: artOfScene(scene) })),
  };
}

let telling = false;
/** Several changes in a row reach the menu as one. */
function tellTray() {
  if (telling) return;
  telling = true;
  queueMicrotask(() => {
    telling = false;
    emitTo("tray", "state", trayState());
  });
}

/** A small store for things that come from Rust. */
function signal<T>(value: T) {
  const listeners = new Set<() => void>();
  return {
    set(next: T) {
      value = next;
      listeners.forEach((notify) => notify());
    },
    get: () => value,
    use: () =>
      useSyncExternalStore(
        (notify) => {
          listeners.add(notify);
          return () => listeners.delete(notify);
        },
        () => value,
      ),
  };
}
export const newest = signal<Release | null>(null);
const SILENCE = { level: 0, claps: 0, at: 0, deaf: false, resting: false };
/** The microphone: how loud it is, how many claps it heard last, whether it works, and whether it is
 * off because of the hours. */
export const heard = signal(SILENCE);

let hearing = "";
/** Turns the microphone on or off. Runs again every few seconds because of the hours. */
function hear() {
  const { claps, sensitivity, clapGap, clapHours, microphone } = getSettings();
  const on = claps && inHours(clapHours, new Date().toTimeString().slice(0, 5));
  const wanted = on ? `${sensitivity} ${clapGap} ${microphone}` : "off";
  if (heard.get().resting !== (claps && !on)) heard.set({ ...SILENCE, resting: claps && !on });
  if (wanted === hearing || (!hearing && !on)) return;
  hearing = wanted;
  if (!on) heard.set({ ...SILENCE, resting: claps });
  invoke("listen", { on, microphone, sensitivity, gap: clapGap });
}

let watching = JSON.stringify(toWatch([]));
/** Tells Rust which programs the automations are about. */
function watch() {
  const wanted = toWatch(getSettings().rules);
  if (JSON.stringify(wanted) === watching) return;
  watching = JSON.stringify(wanted);
  invoke("watch_computer", wanted);
}
export const settingsOpen = signal(false);

export async function checkUpdate() {
  newest.set(await invoke<Release | null>("check_update"));
  return newest.get();
}

const DAY = 24 * 3600_000;
const START_ACTION_AFTER = 6000;

/** Everything that works without the window: claps, automations, the tray menu, updates. */
export async function startBackground() {
  let applied: Settings | undefined;
  const apply = () => {
    const now = getSettings();
    applyAppearance(now);
    if (now.size !== applied?.size) getCurrentWebview().setZoom(now.size / 100);
    hear();
    watch();
    applied = now;
    tellTray();
  };
  apply();
  onSettings(apply);
  setInterval(hear, 10_000);
  setInterval(checkTimes, 5000);
  await listen<Seen>("seen", ({ payload }) => onSeen(payload));
  onLights(tellTray);
  onScenes(tellTray);

  await listen<number>("level", ({ payload }) => heard.set({ ...heard.get(), level: payload, deaf: false }));
  await listen("deaf", () => heard.set({ ...heard.get(), level: 0, deaf: true }));
  await listen<number>("claps", ({ payload }) => {
    heard.set({ ...heard.get(), claps: payload, at: Date.now() });
    const { action, lights } = getSettings().clapSteps[payload - 1];
    act(action, lights);
  });
  await listen<TrayRequest>("tray", ({ payload: request }) => {
    if (request.type === "hello") tellTray();
    else if (request.type === "all") setAll({ on: request.on });
    else if (request.type === "brightness") setAll({ brightness: request.brightness });
    else if (request.type === "light") change(request.id, { on: request.on });
    else if (request.type === "settings") settingsOpen.set(true);
    else {
      const scene = getScenes().find(({ id }) => id === request.id);
      if (scene) playScene(scene);
    }
  });

  const { onStart } = getSettings();
  // Bulbs need a few seconds to connect.
  if (onStart !== "none") setTimeout(() => act(onStart), START_ACTION_AFTER);
  const look = async () => {
    if (!getSettings().updates || !(await invoke<{ updates: boolean }>("about")).updates) return;
    // Being offline is no reason to bother anyone.
    await checkUpdate().catch(() => {});
  };
  look();
  setInterval(look, DAY);
}

export function resetSettings(defaults: Settings) {
  const before = getSettings();
  changeSettings({ ...defaults, clapSets: before.clapSets, rules: before.rules });
  toast("Settings are back to the start", () => changeSettings(before));
}
