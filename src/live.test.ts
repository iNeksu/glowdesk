import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke: async () => null } },
});
const { accentOf, colorsNow, colorsOfList, colorsOfLook, softColors } = await import("./live.ts");
const { GALLERY } = await import("./gallery.ts");

const light = { id: "a", kind: "pc", mode: "effect", modes: "", effect: 0, points: 24 };
const idOf = (name: string) => GALLERY.find((effect) => effect.name === name)!.id;

test("a light with single LEDs shows several colors, and one without shows one", () => {
  const rainbow = { ...light, custom: idOf("Rainbow loop") } as never;
  assert.equal(new Set(colorsNow(rainbow)).size, 9);
  assert.equal(colorsNow({ ...(rainbow as object), points: 1 } as never).length, 1);
  assert.ok(new Set(colorsOfLook({ mode: "effect", custom: idOf("Rainbow loop") })).size > 2);
});

test("the accent takes the brightest color and stays visible", () => {
  assert.equal(accentOf(["rgb(0 0 0)", "rgb(100 50 0)", "rgb(10 0 0)"]), "rgb(200 100 0)");
  assert.equal(accentOf(["rgb(1 0 2)"]), "rgb(148 156 176)");
  assert.equal(accentOf(["rgb(255 0 0)"]), "rgb(255 0 0)");
});

test("the background leaves out dark colors and stops changing while the light is dark", () => {
  assert.deepEqual(softColors(["rgb(0 0 0)", "rgb(20 0 0)", "rgb(0 0 235)"]), Array(3).fill("rgb(0 0 235)"));
  assert.deepEqual(softColors(["rgb(47 0 0)"]), Array(3).fill("rgb(235 0 0)"));
  assert.equal(softColors(["rgb(3 0 0)"]), undefined);
});

test("a bulb's sequence takes the colors of its effects", () => {
  assert.deepEqual(colorsOfList("hue", [1]), ["rgb(255 130 40)", "rgb(255 180 95)"]);
  assert.equal(colorsOfList("triones", [37]).length, 7);
});
