import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke: async () => null } },
});
const { DEFAULTS, inHours, readSettings } = await import("./settings.ts");

test("claps from an earlier version keep what they did", () => {
  const { clapSteps, theme, ...rest } = readSettings({ oneClap: "none", twoClaps: "off", threeClaps: "scene:relax", theme: "light" });
  assert.deepEqual(clapSteps.map(({ action }) => action), ["none", "off", "scene:relax", "none"]);
  assert.equal(theme, "light");
  assert.ok(!("twoClaps" in rest));
  assert.deepEqual(readSettings({}), DEFAULTS);
});

test("hours can go past midnight", () => {
  const evening = { on: true, from: "18:00", to: "23:00" };
  assert.deepEqual(["17:59", "18:00", "23:00"].map((now) => inHours(evening, now)), [false, true, false]);
  const night = { on: true, from: "22:00", to: "06:00" };
  assert.deepEqual(["21:00", "23:30", "05:59", "06:00"].map((now) => inHours(night, now)), [false, true, true, false]);
  assert.ok(inHours({ ...evening, on: false }, "03:00"));
});
