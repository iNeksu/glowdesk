import assert from "node:assert/strict";
import { mock, test } from "node:test";

const CONNECTED = { name: "Desk", light: { on: true }, mirek_range: [153, 500], modes: "hue", effects: [] };

const ABILITIES = { interval: 200, fades: true };
let checks = 0;
let answers: (() => unknown)[] = [];
const sent: [string, any][] = [];
async function invoke(command: string, args: unknown) {
  if (command === "load" || command === "save") return null;
  if (command === "check") {
    checks++;
    return ABILITIES;
  }
  sent.push([command, args]);
  return answers.shift()?.();
}
Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke } },
});
mock.timers.enable({ apis: ["setTimeout"] });
const { add, change, find, findPcLights, remove, retryNow } = await import("./lights.ts");

const status = (id: string) => find(id)!.status;
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a light that does not answer says when it tries again, and never asks for pairing", async () => {
  answers = [...Array(8).fill(() => Promise.reject("gone")), () => CONNECTED];
  add({ id: "a", kind: "hue", name: "Desk" });
  assert.equal(status("a"), "connecting");
  await settle();
  for (let tries = 1; tries < 8; tries++) {
    assert.deepEqual([status("a"), find("a")!.tries, find("a")!.retryAt > 0], ["retrying", tries, true]);
    mock.timers.tick(5000);
    await settle();
  }
  retryNow("a");
  await settle();
  assert.deepEqual([status("a"), find("a")!.tries], ["ready", 0]);
});

test("a new light is measured once", async () => {
  assert.deepEqual([checks, find("a")!.abilities, find("a")!.checking], [1, ABILITIES, false]);
  await change("a", { brightness: 90 });
  await settle();
  assert.equal(checks, 1);
});

test("a bulb that refuses the pairing is left alone until it is paired again", async () => {
  answers = [() => null, () => CONNECTED];
  add({ id: "b", kind: "hue", name: "Desk" });
  await settle();
  mock.timers.tick(60000);
  await settle();
  assert.deepEqual([status("b"), answers.length], ["unpaired", 1]);
  add({ id: "b", kind: "hue", name: "Desk" });
  await settle();
  assert.equal(status("b"), "ready");
});

test("a custom effect plays, keeps playing after a dropped connection, and gives way to a color", async () => {
  await change("b", { mode: "effect", custom: "aurora" });
  const [command, { frames, append }] = sent.at(-1)!;
  assert.deepEqual([command, append, frames.length > 10], ["play", false, true]);

  answers = [() => Promise.reject("gone"), () => Promise.reject("gone"), () => CONNECTED];
  await change("b", { brightness: 100 });
  await settle();
  assert.equal(status("b"), "retrying");
  mock.timers.tick(5000);
  await settle();
  assert.equal(sent.at(-1)![0], "play");
  assert.ok(sent.at(-1)![1].frames.every(({ light }: any) => light.brightness <= 100));

  await change("b", { mode: "color" });
  assert.equal(sent.at(-1)![0], "set_light");
  assert.equal(sent.at(-1)![1].update.brightness, 100);
});

test("a light that follows the music takes its own options and gives way to a color", async () => {
  await change("b", { mode: "music", brightness: 80 });
  const [command, { options }] = sent.at(-1)!;
  assert.deepEqual([command, options.source, options.brightness, options.interval], ["follow", "music", 80, 200]);
  assert.ok(options.colors.length > 1 && options.colors.flat().every((v: number) => v >= 0 && v <= 255));
  await change("b", { mode: "screen", screen: { monitor: "", area: "left", smooth: 0, reverse: true } });
  assert.deepEqual([sent.at(-1)![1].options.source, sent.at(-1)![1].options.area], ["screen", [0, 0, 0.25, 1]]);
  await change("b", { mode: "color" });
  assert.deepEqual([sent.at(-1)![0], sent.at(-1)![1].update.brightness], ["set_light", 80]);
});

test("a scene with a deleted effect only sets the brightness", async () => {
  await change("b", { on: true, mode: "effect", custom: "deleted", brightness: 60 });
  assert.deepEqual(sent.at(-1)![1].update, { on: true, brightness: 60 });
});

test("a light of this computer that was removed stays away until someone looks for it", async () => {
  const board = () => [{ id: "board", name: "Board" }];
  answers = [board, () => ({ ...CONNECTED, name: null, light: {}, modes: "" })];
  assert.equal(await findPcLights(), 1);
  await settle();
  // Nothing is sent before the first change.
  assert.deepEqual([status("board"), find("board")!.on, sent.at(-1)![0]], ["ready", false, "connect"]);
  await change("board", { mode: "color", hue: 0, saturation: 100 });
  assert.deepEqual(sent.at(-1)![1].update.rgb, [255, 0, 0]);
  await change("board", { mode: "effect", custom: "aurora" });
  assert.ok(sent.at(-1)![1].frames.every(({ light }: any) => light.rgb && !light.xy));

  answers = [() => null, board, board];
  await remove(find("board")!);
  assert.equal(await findPcLights(), 0);
  assert.equal(await findPcLights(true), 1);
});
