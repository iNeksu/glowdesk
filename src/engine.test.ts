import assert from "node:assert/strict";
import { test } from "node:test";
import { CodeError, compileCode, FUNCTIONS } from "./code.ts";
import { calm, compile, newMotion, toFrames, type Stop, type Target, type VisualEffect } from "./engine.ts";
import { GALLERY } from "./gallery.ts";
import { MELK } from "./melk.ts";
import { MIX_COLORS, mixOf, STYLE_NAMES, type MixColor } from "./mix.ts";
import { REFERENCE } from "./reference.ts";

const at = { t: 3, i: 0, n: 1 };
const run = (code: string, scope = at) => compileCode(code)(scope);
const near = (a: number[], b: number[], by = 0.01) => a.forEach((v, k) => assert.ok(Math.abs(v - b[k]) < by, `${a} is not ${b}`));

test("code follows the usual order of operations", () => {
  const value = (code: string) => run(`color = rgb(255 * (${code}), 0, 0)`)[0];
  near([value("2 + 3 * 4 == 14"), value("-2 ^ 2 == -4"), value("2 ^ 3 ^ 2 == 512"), value("10 - 4 - 3 == 3")], [1, 1, 1, 1]);
  near([value("(-7) % 5 == 3"), value("t > 2 && t < 4"), value("t > 5 ? 0 : 0.5")], [1, 1, 0.5]);
});

test("code sets colors through hue or directly", () => {
  near(run("hue = 120\nbright = 50"), [0, 0.5, 0]);
  near(run("# note\nx = 0.5; color = mix(rgb(255,0,0), rgb(255,0,0), x)"), [1, 0, 0]);
  near(run("color = rgb(\n255,\n0, 0)"), [1, 0, 0]);
});

test("a mistake names its line and stops there", () => {
  const wrong: [string, number, RegExp][] = [
    ["hue = 1\nbright = foo", 2, /foo has no value/],
    ["hue = wave()", 1, /takes 1 to 2 values/],
    ["hue = (1 + 2", 1, /Expected "\)"/],
    ["hue = 1 +", 1, /value/i],
    ["t = 4", 1, /taken/],
    ["x = 4", 1, /Set color/],
    ["hue = constructor(1)", 1, /no function/],
    ["hue = toString", 1, /no value/],
    ["hue = 1 $ 2", 1, /does not belong/],
    [`hue = ${"(".repeat(5000)}1`, 1, /brackets/],
  ];
  for (const [code, line, message] of wrong)
    assert.throws(() => compileCode(code), (error) => error instanceof CodeError && error.line === line && message.test(error.message), code);
});

test("code can never send a light something that is not a color", () => {
  for (const code of ["hue = 1 / 0", "bright = log(-1)", "color = rgb(1/0, 0/0, 900)", "color = mix(5, hsv(999999999999, 2, 3), 9)", "hue = saw(0)"])
    for (const v of run(code)) assert.ok(v >= 0 && v <= 1, code);
});

test("every function is explained and every example works", () => {
  const examples = REFERENCE.flatMap(({ entries }) => entries.map(([example]) => example));
  for (const name of Object.keys(FUNCTIONS)) assert.ok(examples.some((example) => example.includes(`${name}(`)), name);
  for (const example of examples) compileCode(example.includes("=") ? example : `x = ${example}\nhue = 1`);
});

const stop = (hue: number, seconds: number, more?: Partial<Stop>): Stop => ({
  ...{ hue, saturation: 100, brightness: 100, seconds, hold: 0, ease: "linear", ...more },
});
const visual = (stops: Stop[], more?: Partial<VisualEffect>): VisualEffect => ({
  ...{ id: "x", name: "x", kind: "visual", stops, motions: [], order: "forward", path: "direct", repeat: 0, soften: 0, spread: 0 },
  ...more,
});

test("colors play in the chosen order, hold and stop", () => {
  const stops = [stop(0, 1, { ease: "jump" }), stop(120, 1, { ease: "jump" }), stop(240, 1, { ease: "jump" })];
  const [red, green, blue] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const forward = compile(visual(stops));
  [red, green, blue, red].forEach((color, second) => near(forward(second + 0.5), color));
  const back = compile(visual(stops, { order: "reverse" }));
  [blue, green, red].forEach((color, second) => near(back(second + 0.5), color));
  const both = compile(visual(stops, { order: "pingpong" }));
  [red, green, blue, blue, green, red, red].forEach((color, second) => near(both(second + 0.5), color));
  near(compile(visual(stops, { repeat: 2 }))(500), blue);
  near(compile(visual([stop(0, 10, { hold: 50 }), stop(120, 10)]))(4.9), red);
  const mixed = compile(visual(stops, { order: "shuffle" }));
  assert.equal(new Set([0.5, 1.5, 2.5].map((t) => String(mixed(t)))).size, 3);
});

test("an offset puts lights at different places in the effect", () => {
  const sampler = compile(visual([stop(0, 5, { ease: "jump" }), stop(120, 5, { ease: "jump" })], { spread: 100 }));
  near(sampler(1, 0, 2), [1, 0, 0]);
  near(sampler(1, 1, 2), [0, 1, 0]);
});

const LIGHTS: Target[] = [
  { kind: "strip", brightness: 200, speed: 127, abilities: { interval: 33, fades: false } },
  { kind: "strip", brightness: 1, speed: 254 },
  { kind: "hue", brightness: 200, speed: 127, abilities: { interval: 200, fades: true } },
  { kind: "hue", brightness: 1, speed: 1 },
];

test("every effect in the gallery sends valid looks and is smooth", () => {
  assert.equal(new Set(GALLERY.map(({ id }) => id)).size, GALLERY.length);
  for (const effect of GALLERY) {
    if (effect.kind === "list" && effect.modes === "melk")
      for (const { effect: id } of effect.items) assert.ok(Object.values(MELK).some((modes) => id in modes));
    const sampler = compile(effect);
    for (const light of LIGHTS) {
      const frames = toFrames(effect, sampler, light, 0, 60_000);
      const total = frames.reduce((sum, { ms }) => sum + ms, 0);
      assert.ok(total >= 59_000, effect.name);
      for (const { light: { xy, rgb, brightness, fade }, ms } of frames) {
        assert.ok(ms >= 20 && brightness >= 1 && brightness <= 254, effect.name);
        assert.ok(effect.kind === "list" || (xy ?? rgb!).every((v) => Number.isInteger(v) && v >= 0 && v <= (xy ? 65535 : 255)), effect.name);
        assert.ok(fade === undefined || Number.isInteger(fade), effect.name);
      }
    }
    if (effect.kind === "list" || effect.name === "Distant storm") continue;
    // At 30 steps a second no channel may move more than the eye takes as a glide.
    for (let k = 1; k < 1800; k++) {
      // The seventh of 24 LEDs, so effects that run along them are checked in the middle too.
      const led = k % 2 ? [6, 24] : [];
      const [a, b] = [sampler((k - 1) / 30, ...led), sampler(k / 30, ...led)];
      a.forEach((v, c) => assert.ok(Math.abs(v - b[c]) < (effect.name === "Heartbeat" ? 0.25 : 0.13), `${effect.name} jumps at ${k / 30} s`));
    }
  }
});

test("a light with single LEDs gets a color for each point", () => {
  const board: Target = { kind: "pc", brightness: 254, speed: 127, abilities: { interval: 50, fades: false }, points: 24 };
  const colorsAt = (name: string, points = 24) => {
    const effect = GALLERY.find((effect) => effect.name === name)!;
    return toFrames(effect, compile(effect), { ...board, points }, 0, 2000);
  };
  const [first] = colorsAt("Rainbow loop");
  assert.equal(first.light.colors!.length, 24);
  assert.deepEqual([first.light.colors![0], first.light.rgb], [[215, 0, 0], undefined]);
  // Half a turn along the LEDs is the opposite color.
  assert.deepEqual(first.light.colors![12], [0, 215, 215]);
  assert.ok(colorsAt("Rainbow loop", 1)[0].light.rgb);
});

test("chunks of an effect continue where the last one ended", () => {
  const effect = visual([stop(0, 3), stop(200, 4)], { motions: [newMotion("flicker")] });
  const [sampler, light] = [compile(effect), LIGHTS[0]];
  const step = light.abilities!.interval;
  const whole = toFrames(effect, sampler, light, 0, step * 200).flatMap(({ light, ms }) => Array(ms / step).fill(light.rgb));
  const parts = [0, 100].flatMap((k) =>
    toFrames(effect, sampler, light, (k * step) / 1000, step * 100).flatMap(({ light, ms }) => Array(ms / step).fill(light.rgb)),
  );
  whole.forEach((rgb, k) => near(rgb, parts[k], 26));
});

test("brightness never flashes more than 3 times a second", () => {
  const strobe = Array.from({ length: 200 }, (_, k) => (k % 2 ? [1, 1, 1] : [0, 0, 0]));
  let changes = 0;
  calm(strobe, 50).forEach((rgb, k, all) => k && rgb[0] !== all[k - 1][0] && changes++);
  // 10 seconds, and two changes make a flash.
  assert.ok(changes > 10 && changes <= 60, String(changes));
});

test("a mix finds the strip's modes for its colors", () => {
  assert.deepEqual(mixOf("Tail", ["Blue"], "both"), [29, 30]);
  assert.deepEqual(mixOf("Curtain", ["Red"], "forward"), [64]);
  for (const style of STYLE_NAMES)
    for (const color of Object.keys(MIX_COLORS) as MixColor[]) {
      // Nothing flows in white on white.
      const known = color !== "White" || !style.includes("hite");
      assert.equal(mixOf(style, [color], "both").length > 0, known, `${color} ${style}`);
    }
});
