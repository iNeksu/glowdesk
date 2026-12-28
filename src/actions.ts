import { getOwn } from "./custom.ts";
import { GALLERY } from "./gallery.ts";
import { all, change, find, type Light, type Look } from "./lights.ts";
import { getScenes, isActive, looksFor, scenesOf, type Scene } from "./scenes.ts";
import { COLORS, type Rule } from "./settings.ts";

const ready = () => all().filter((light) => light.status === "ready");

/** A saved scene knows which lights were off. The others leave dark lights alone. */
export function targetsOf(scene: Scene, lights = ready()): Light[] {
  const lit = lights.filter((light) => light.on);
  return lit.length && !scene.byLight ? lit : lights;
}

export const playScene = (scene: Scene, targets = targetsOf(scene)) =>
  looksFor(scene, targets).forEach(([light, look]) => change(light.id, look));

/** Every scene for lights that are still here. The names tell which light a scene is for. */
export const namedScenes = () =>
  getScenes().flatMap((scene) => {
    if (!scene.light) return [scene];
    const light = find(scene.light);
    return light ? [{ ...scene, name: `${scene.name} (${light.name})` }] : [];
  });

/** Changes the lights that are on, or all of them when none is. */
export function setAll(look: Look, lights = ready()) {
  const lit = lights.filter((light) => light.on);
  (lit.length && look.on === undefined ? lit : lights).forEach(({ id }) => change(id, look));
}

/** Where "next scene" is, for when a light has changed since and no scene matches. */
let current = -1;

/** `target` is "all", "lit" for the ones that are on, or the id of one light. */
export function act(action: Rule["action"], target = "all") {
  const lights = ready().filter(({ id, on }) => target === "all" || id === target || (target === "lit" && on));
  if (!lights.length) return;
  const lit = lights.filter((light) => light.on);
  const [kind, value] = [action.split(":")[0], action.slice(action.indexOf(":") + 1)];

  if (kind === "on" || kind === "off") setAll({ on: kind === "on" }, lights);
  else if (kind === "toggle") setAll({ on: !lit.length }, lights);
  else if (kind === "brighter" || kind === "dimmer") {
    const by = kind === "brighter" ? 64 : -64;
    for (const { id, brightness } of lit) change(id, { brightness: Math.min(254, Math.max(5, brightness + by)) });
  } else if (kind === "level") setAll({ brightness: Math.round(Number(value) * 2.54) }, lights);
  else if (kind === "next") {
    const scenes = scenesOf(target === "all" || target === "lit" ? undefined : target);
    if (!scenes.length) return;
    const active = scenes.findIndex((scene) => isActive(scene, targetsOf(scene, lights)));
    current = ((active < 0 ? current : active) + 1) % scenes.length;
    playScene(scenes[current], targetsOf(scenes[current], lights));
  } else if (kind === "nextEffect") {
    // Lists only suit the strip they were made for.
    const effects = [...getOwn(), ...GALLERY].filter((effect) => effect.kind !== "list");
    const { mode, custom } = lit[0] ?? lights[0];
    const active = mode === "effect" ? effects.findIndex(({ id }) => id === custom) : -1;
    setAll({ mode: "effect", custom: effects[(active + 1) % effects.length].id }, lights);
  } else if (kind === "random") setAll({ mode: "color", hue: Math.floor(Math.random() * 360), saturation: 90 }, lights);
  else if (kind === "music" || kind === "screen") setAll({ mode: kind }, lights);
  else if (kind === "effect") setAll({ mode: "effect", custom: value }, lights);
  else if (kind === "color" && COLORS[value]) {
    const [hue, saturation] = COLORS[value];
    if (saturation !== undefined) setAll({ mode: "color", hue, saturation }, lights);
    else playScene({ id: "", name: "", looks: [{ mode: "white", mirek: hue }] }, lit.length ? lit : lights);
  } else if (kind === "scene") {
    const scene = getScenes().find(({ id }) => id === value);
    if (scene) playScene(scene, targetsOf(scene, lights));
  }
}
