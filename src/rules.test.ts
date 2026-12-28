import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Rule } from "./settings.ts";

const sent: any[] = [];
const CONNECTED = { name: "Desk", light: { on: false }, mirek_range: [153, 450], modes: "", effects: [] };
async function invoke(command: string, args: any) {
  if (command === "connect") return CONNECTED;
  if (command === "check") return { interval: 200, fades: true };
  if (command === "set_light") sent.push(args.update);
  return null;
}
Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke } },
});
const { add, change, find } = await import("./lights.ts");
const { changeSettings } = await import("./settings.ts");
const { isDue, onSeen, run, toWatch } = await import("./rules.ts");
const settle = () => new Promise((resolve) => setImmediate(resolve));

const rule = (changes: Partial<Rule>): Rule => ({
  ...{ id: "r", on: true, when: "time", at: "07:00", days: [1, 2, 3, 4, 5], app: "" },
  ...{ action: "on", lights: "all", minutes: 0, ...changes },
});
/** 5 January 2026 was a Monday. */
const time = (day: number, hours: number, minutes: number, seconds = 0) => new Date(2026, 0, day, hours, minutes, seconds).getTime();

test("a time comes once, on its days, and not long after the computer slept through it", () => {
  const wake = rule({});
  assert.ok(isDue(wake, time(5, 6, 59, 58), time(5, 7, 0, 3)));
  assert.ok(!isDue(wake, time(5, 7, 0, 3), time(5, 7, 0, 8)));
  assert.ok(!isDue(wake, time(4, 6, 59, 58), time(4, 7, 0, 3)));
  assert.ok(!isDue(rule({ on: false }), time(5, 6, 59), time(5, 7, 1)));
  assert.ok(isDue(wake, time(5, 1, 0), time(5, 7, 4)));
  assert.ok(!isDue(wake, time(5, 1, 0), time(5, 9, 0)));
  // Friday night, noticed on Saturday.
  assert.ok(isDue(rule({ at: "23:59" }), time(9, 23, 58), time(10, 0, 1)));
});

test("only the programs in active rules are watched", () => {
  const game = { when: "open", app: "Game.exe" } as const;
  assert.deepEqual(toWatch([rule({}), rule({ ...game, on: false })]), { on: false, apps: [] });
  assert.deepEqual(toWatch([rule(game), rule({ ...game, when: "close" }), rule({ when: "lock" })]), { on: true, apps: ["game.exe"] });
});

test("the lights come back the way they were", async () => {
  add({ id: "a", kind: "hue", name: "Desk" });
  add({ id: "b", kind: "hue", name: "Shelf" });
  await settle();
  await change("a", { on: true, brightness: 90, mode: "color", hue: 200, saturation: 80 });
  changeSettings({ rules: [rule({ when: "lock", action: "off" }), rule({ when: "unlock", action: "back" })] });
  onSeen({ when: "lock", app: "" });
  assert.deepEqual([find("a")!.on, find("b")!.on], [false, false]);
  onSeen({ when: "unlock", app: "" });
  assert.deepEqual([find("a")!.on, find("a")!.brightness, find("b")!.on], [true, 90, false]);
  await settle();
});

test("a slow start begins dim and warm, ends as asked, and stops for a change by hand", async () => {
  mock.timers.enable({ apis: ["setInterval", "Date"], now: time(5, 7, 0) });
  await change("b", { on: false, mode: "white", mirek: 200, brightness: 200 });
  sent.length = 0;
  run({ action: "on", lights: "b", minutes: 10 });
  await settle();
  assert.deepEqual([sent.length, sent[0].on, sent[0].brightness, sent[0].mirek], [1, true, 1, 450]);
  mock.timers.tick(5 * 60_000);
  await settle();
  assert.ok(Math.abs(find("b")!.brightness - 100) < 3 && Math.abs(find("b")!.mirek - 325) < 3);
  mock.timers.tick(5 * 60_000);
  assert.deepEqual([find("b")!.brightness, find("b")!.mirek], [200, 200]);

  run({ action: "off", lights: "b", minutes: 10 });
  mock.timers.tick(60_000);
  await change("b", { brightness: 250 });
  mock.timers.tick(10 * 60_000);
  assert.deepEqual([find("b")!.on, find("b")!.brightness], [true, 250]);

  // After fading out, the light does not come back at 1%.
  run({ action: "off", lights: "b", minutes: 1 });
  mock.timers.tick(61_000);
  assert.equal(find("b")!.on, false);
  await change("b", { on: true });
  assert.equal(find("b")!.brightness, 250);
  await settle();
  mock.timers.reset();
});
