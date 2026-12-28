import assert from "node:assert/strict";
import { test } from "node:test";
import type { Light } from "./lights.ts";

Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke: async () => null } },
});
const { addScene, bringBack, capture, getScenes, hiddenCount, isActive, looksFor, removeScene, replaceScene, savedAs, scenesOf } = await import("./scenes.ts");

const light = (id: string, changes: Partial<Light> = {}): Light => ({
  ...{ id, kind: "hue", name: id, status: "ready", on: true, brightness: 100, mode: "white", mirek: 300 },
  ...{ hue: 0, saturation: 0, effect: 0, speed: 1, mirekRange: [153, 447], modes: "", effects: [] },
  ...(changes as object),
});

test("a built-in scene cycles its colors and stays in the light's white range", () => {
  const scene = { id: "s", name: "s", looks: [{ mirek: 500 }, { mirek: 200 }] };
  const looks = looksFor(scene, [light("a"), light("b"), light("c")]);
  assert.deepEqual(looks.map(([, look]) => look.mirek), [447, 200, 447]);
});

test("a saved scene restores what it captured and skips lights added later", () => {
  const before = [light("a", { mode: "color", hue: 200, saturation: 50 }), light("b", { on: false })];
  const scene = { id: "s", name: "s", byLight: capture(before) };
  assert.ok(isActive(scene, before));
  assert.ok(!isActive(scene, [light("a"), light("b")]));
  assert.deepEqual(looksFor(scene, [light("new")]), []);
});

test("a scene belongs to the light it was saved for, or to all lights", () => {
  addScene({ id: "all", name: "all", byLight: {} });
  addScene({ id: "mine", name: "mine", byLight: {}, light: "a" });
  const own = (...of: Parameters<typeof scenesOf>) => scenesOf(...of).flatMap(({ id, looks }) => (looks ? [] : [id]));
  assert.deepEqual([own(), own("a"), own("b"), own("a", true)], [["all"], ["mine"], [], ["mine", "all"]]);
});

test("saving under the same name can replace the scene and keeps its place and id", () => {
  assert.equal(savedAs("MINE", "a")!.id, "mine");
  assert.equal(savedAs("mine", "b"), undefined);
  assert.equal(savedAs("mine"), undefined);
  const before = getScenes();
  const undo = replaceScene(savedAs("mine", "a")!, { a: { on: false } });
  assert.deepEqual(getScenes().map(({ id }) => id), before.map(({ id }) => id));
  assert.deepEqual(savedAs("mine", "a")!.byLight, { a: { on: false } });
  undo();
  assert.deepEqual(savedAs("mine", "a")!.byLight, {});
});

test("a scene remembers how a light follows the music", () => {
  const following = [light("a", { mode: "music", music: { style: "beat", palette: "Fire", smooth: 10, reverse: false } })];
  const scene = { id: "s", name: "s", byLight: capture(following) };
  assert.ok(isActive(scene, following));
  assert.ok(!isActive(scene, [light("a", { mode: "music" })]));
});

test("a deleted scene can come back to its place, built-in ones too", () => {
  const before = getScenes().map(({ id }) => id);
  const undo = ["all", "relax", "tokyo"].map((id) => removeScene(getScenes().find((scene) => scene.id === id)!));
  assert.equal(getScenes().length, before.length - 3);
  undo[0]();
  undo[1]();
  assert.equal(hiddenCount(), 1);
  bringBack();
  assert.deepEqual(getScenes().map(({ id }) => id), before);
});
