import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke: async () => null } },
});
const { readEffect } = await import("./custom.ts");
const { GALLERY } = await import("./gallery.ts");
const { compile } = await import("./engine.ts");

test("an effect survives being copied and pasted", () => {
  for (const effect of GALLERY) assert.deepEqual(readEffect(JSON.parse(JSON.stringify(effect))), effect);
});

test("an effect from the first version still works", () => {
  const old = { id: "a", name: "Mine", fade: false, steps: [{ hue: 10, saturation: 90, brightness: 127, seconds: 1 }] };
  const effect = readEffect(old)!;
  assert.ok(effect.kind === "visual" && effect.id === "a" && effect.stops[0].ease === "jump");
  assert.equal(effect.stops[0].brightness, 50);
});

test("nonsense from the clipboard is refused or made safe", () => {
  for (const raw of [null, 4, "x", {}, { stops: [] }, { stops: "abc" }, { kind: "code", code: "fetch(1)" }, { kind: "list", items: [] }])
    assert.equal(readEffect(raw), undefined, JSON.stringify(raw));
  const wild = readEffect({
    name: "x".repeat(500),
    stops: [{ hue: 1e9, seconds: -4, ease: "constructor", brightness: "9" }],
    motions: [{ type: "toString" }, { type: "breathe", values: { seconds: 0, depth: null } }],
    order: "__proto__",
    repeat: Infinity,
  })!;
  assert.ok(wild.kind === "visual" && wild.name.length === 24 && wild.motions.length === 1 && wild.order === "forward");
  for (const v of compile(wild)(12)) assert.ok(v >= 0 && v <= 1);
});
