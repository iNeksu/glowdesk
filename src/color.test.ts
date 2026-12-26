import assert from "node:assert/strict";
import { test } from "node:test";
import { fromXy, mirekToRgb, toXy } from "./color.ts";

test("pure red lands on the sRGB red primary", () => {
  const [x, y] = toXy({ hue: 0, saturation: 100 });
  assert.ok(Math.abs(x / 65535 - 0.64) < 0.001 && Math.abs(y / 65535 - 0.33) < 0.001);
});

test("colors survive the trip to the bulb and back", () => {
  for (let hue = 0; hue < 360; hue += 15) {
    for (const saturation of [30, 60, 100]) {
      const back = fromXy(toXy({ hue, saturation }));
      const drift = Math.abs(((back.hue - hue + 540) % 360) - 180);
      assert.ok(drift <= 1 && Math.abs(back.saturation - saturation) <= 1, `${hue}/${saturation} became ${JSON.stringify(back)}`);
    }
  }
});

test("odd input still gives a usable color", () => {
  for (const xy of [[0, 0], [65535, 65535], [65535, 0]] as [number, number][]) {
    const { hue, saturation } = fromXy(xy);
    assert.ok(Number.isFinite(hue) && Number.isFinite(saturation));
  }
});

test("warm white has less blue than cold white", () => {
  const [warm, cold] = [mirekToRgb(454), mirekToRgb(153)];
  assert.ok(warm[2] < 100 && cold[2] > 240);
  assert.ok([...warm, ...cold].every((v) => Number.isInteger(v) && v >= 0 && v <= 255));
});
