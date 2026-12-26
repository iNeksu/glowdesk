import { newMotion, type CodeEffect, type CustomEffect, type ListEffect, type MotionType, type Stop, type VisualEffect } from "./engine.ts";
import { mixOf, SMOOTH_SPEED } from "./mix.ts";

const stop = (hue: number, saturation: number, brightness: number, seconds: number, more?: Partial<Stop>): Stop => ({
  ...{ hue, saturation, brightness, seconds, hold: 0, ease: "smooth", ...more },
});
const motion = (type: MotionType, values: Record<string, number>) => {
  const start = newMotion(type);
  return { ...start, values: { ...start.values, ...values } };
};
const id = (name: string) => name.toLowerCase().replaceAll(" ", "-");
const visual = (name: string, stops: Stop[], more?: Partial<VisualEffect>): VisualEffect => ({
  ...{ id: id(name), name, kind: "visual", stops, motions: [], order: "forward", path: "direct" },
  ...{ repeat: 0, soften: 0, spread: 0, ...more },
});
const code = (name: string, lines: string[], spread = 0): CodeEffect => ({
  ...{ id: id(name), name, kind: "code", code: lines.join("\n"), spread },
});
const list = (name: string, modes: string, speed: number, seconds: number, effects: number[]): ListEffect => ({
  ...{ id: id(name), name, kind: "list", modes, spread: 0 },
  items: effects.map((effect) => ({ effect, seconds, speed })),
});

/** The effects that come with Glowdesk. */
export const GALLERY: CustomEffect[] = [
  code("Aurora", [
    "# Green curtains with a violet edge",
    "edge = smooth(0.55, 0.9, noise(t / 7))",
    "hue = mix(135 + 45 * noise(t / 5), 285, edge)",
    "sat = 75 + 20 * noise(t / 4 + 30)",
    "bright = 30 + 65 * noise(t / 3.5 + 60)",
  ], 30),
  visual("Tidal", [stop(188, 85, 80, 5), stop(212, 95, 45, 6), stop(172, 75, 70, 5), stop(228, 95, 35, 6)], {
    motions: [motion("breathe", { seconds: 7, depth: 30 }), motion("drift", { degrees: 12, seconds: 4 })],
    spread: 25,
  }),
  code("Embers", [
    "# Slow heat with a quick shimmer on top",
    "heat = 0.7 * noise(t * 0.6) + 0.3 * noise(t * 2.2 + 50)",
    "hue = 4 + 30 * heat",
    "sat = 100 - 12 * heat",
    "bright = 25 + 70 * heat",
  ], 35),
  visual("Lava lamp", [stop(350, 100, 75, 7), stop(18, 100, 90, 6), stop(320, 95, 65, 8), stop(5, 100, 60, 6)], {
    motions: [motion("drift", { degrees: 14, seconds: 6 })],
    soften: 1.5,
  }),
  code("Velvet", [
    "# Violet and rose that never repeat",
    "color = palette(noise(t / 9) + t / 60, hsv(265, 90, 70), hsv(310, 85, 85), hsv(345, 75, 80), hsv(285, 95, 55))",
  ], 40),
  visual("Color wheel", [0, 120, 240].map((hue) => stop(hue, 100, 90, 12, { ease: "linear" })), { path: "wheel", spread: 50 }),
  code("Deep breath", [
    "# In for 4 seconds, hold for 4, out for 6",
    "x = saw(15) * 15",
    "breath = smooth(0, 4, x) - smooth(8, 14, x)",
    "hue = mix(215, 185, breath)",
    "sat = 80 - 25 * breath",
    "bright = 12 + 78 * breath",
  ]),
  visual("Candlelight", [stop(27, 82, 85, 6), stop(22, 90, 75, 7)], {
    motions: [motion("flicker", { speed: 2.4, depth: 45 }), motion("drift", { degrees: 5, seconds: 1.5 })],
  }),
  visual("Neon night", [stop(312, 95, 95, 5, { hold: 25 }), stop(190, 95, 90, 5, { hold: 25 }), stop(262, 95, 95, 5, { hold: 25 })], {
    path: "wheel",
    spread: 50,
  }),
  code("Plasma", [
    "# Three waves of different length add up",
    "x = sin(t * 0.31) + sin(t * 0.47 + 1.3) + sin(t * 0.73 + 4)",
    "hue = 280 + 45 * x",
    "sat = 90",
    "bright = 70 + 9 * sin(t * 0.9) + 9 * sin(t * 0.4)",
  ], 30),
  visual("Golden hour", [stop(38, 80, 95, 9), stop(22, 88, 85, 9), stop(8, 78, 75, 10), stop(330, 55, 70, 9)], {
    order: "pingpong",
    motions: [motion("breathe", { seconds: 9, depth: 15 })],
  }),
  visual("Distant storm", [stop(226, 80, 22, 8), stop(245, 75, 14, 9), stop(212, 65, 26, 7)], {
    motions: [motion("flash", { minute: 9, strength: 80, seconds: 1.1 })],
  }),
  code("Fireflies", [
    "# Each glow swells and fades at its own moment",
    "one = noise(t * 0.7)^4",
    "two = noise(t * 0.5 + 80)^4",
    "hue = 118 - 55 * smooth(0, 0.5, one + two)",
    "sat = 90",
    "bright = 8 + 85 * min(1, 1.6 * (one + two))",
  ], 60),
  visual("Heartbeat", [stop(352, 98, 100, 8), stop(338, 92, 90, 8)], {
    motions: [motion("heartbeat", { seconds: 1.5, depth: 72 })],
  }),
  visual("Moonlit clouds", [stop(218, 45, 60, 8), stop(205, 25, 75, 7), stop(232, 60, 35, 9)], {
    motions: [motion("flicker", { speed: 0.3, depth: 45 })],
    soften: 1,
  }),
  visual("Cherry blossom", [stop(338, 50, 85, 6), stop(350, 28, 95, 6), stop(322, 60, 75, 7)], {
    motions: [motion("wash", { seconds: 8, depth: 45 }), motion("sparkle", { speed: 1.2, strength: 35 })],
  }),
  code("Cinema glow", [
    "# Light from a film playing in the room",
    "scene = floor(t / 4 + noise(t / 6))",
    "hue = mix(195, 235, noise(t / 3)) - 175 * smooth(0.72, 0.8, noise(t / 9 + 20))",
    "sat = 25 + 45 * noise(t / 4 + 9)",
    "bright = 35 + 45 * noise(t * 0.9) + 15 * noise(t / 5 + scene / 100)",
  ]),
  visual("Emerald pool", [stop(158, 90, 65, 6), stop(176, 85, 85, 5), stop(140, 80, 50, 7)], {
    motions: [motion("flicker", { speed: 1, depth: 30 }), motion("wash", { seconds: 11, depth: 25 })],
  }),
  code("Silk", [
    "# Soft pastels gliding around the wheel",
    "hue = t * 9 + 40 * noise(t / 6)",
    "sat = 48 + 14 * wave(13)",
    "bright = 78 + 14 * wave(8)",
  ], 50),
  visual("Club sweep", [stop(285, 100, 100, 1.6), stop(200, 100, 85, 1.6), stop(330, 100, 100, 1.6), stop(165, 100, 85, 1.6)], {
    motions: [motion("breathe", { seconds: 1.6, depth: 55 })],
    spread: 50,
  }),
  code("Rainbow loop", [
    "# The whole color wheel, turning along the LEDs",
    "hue = (t / 6 + i / n) * 360",
    "sat = 100",
    "bright = 90",
  ]),
  code("Comet", [
    "# A bright head with a fading tail",
    "x = (t / 3 - i / n) % 1",
    "tail = (1 - x)^3",
    "hue = 195 + 70 * x",
    "sat = 45 + 55 * smooth(0, 0.2, x)",
    "bright = 100 * tail * smooth(0, 0.22, x)",
  ]),
  code("Turning halves", [
    "# Two colors that chase each other",
    "x = (i / n - t / 5) % 1",
    "side = smooth(0, 0.25, x) - smooth(0.5, 0.75, x)",
    "hue = mix(320, 190, side)",
    "sat = 95",
    "bright = 85",
  ]),
  code("Ripples", [
    "# Rings of light over deep blue",
    "ring = sin((i / n * 2 - t / 2.5) * 2 * pi)",
    "hue = 215 - 35 * smooth(0, 1, ring)",
    "sat = 90 - 30 * smooth(0.4, 1, ring)",
    "bright = 22 + 70 * smooth(-0.2, 1, ring)",
  ]),
  code("Color currents", [
    "# Two slow waves that mix their colors",
    "a = sin((i / n * 2 + t / 7) * 2 * pi)",
    "b = sin((i / n * 3 - t / 9) * 2 * pi)",
    "hue = 285 + 45 * (a + b)",
    "sat = 90",
    "bright = 62 + 16 * (a - b)",
  ]),
  code("Lava flow", [
    "# Glowing rock with a dark crust",
    "a = sin((i / n * 2 - t / 6) * 2 * pi)",
    "b = sin((i / n * 3 + t / 10) * 2 * pi)",
    "heat = smooth(-1.6, 1.8, a + b)",
    "hue = 42 * heat",
    "sat = 100",
    "bright = 12 + 88 * heat",
  ]),
  code("Scanner", [
    "# One red light that sweeps there and back",
    "x = wave(5)",
    "light = 1 - smooth(0.02, 0.32, abs(i / n - x))",
    "hue = 12 * light",
    "sat = 100",
    "bright = 3 + 97 * light",
  ]),
  code("Twin comets", [
    "# A warm and a cold comet that pass each other",
    "x = (t / 5 - i / n) % 1",
    "y = (t / 5 + i / n) % 1",
    "warm = (1 - x)^3 * smooth(0, 0.22, x)",
    "cold = (1 - y)^3 * smooth(0, 0.22, y)",
    "hue = mix(20, 200, cold / (warm + cold + 0.001))",
    "sat = 90",
    "bright = min(100, 170 * max(warm, cold))",
  ]),
  code("Starfield", [
    "# Each star fades in and out on its own",
    "star = smooth(0.5, 0.95, noise(i * 31.7 + t * 0.8))",
    "hue = 215 + 40 * noise(i * 7.3)",
    "sat = 75 - 60 * star",
    "bright = 8 + 92 * star",
  ]),
  code("Filling up", [
    "# Color climbs to the end and drains again",
    "level = 1.3 * wave(12) - 0.15",
    "lit = 1 - smooth(level - 0.12, level + 0.12, i / n)",
    "hue = 190 + 130 * i / n",
    "sat = 90",
    "bright = 4 + 90 * lit",
  ]),
  code("Sunset belt", [
    "# Evening colors that drift past",
    "color = palette(i / n - t / 14, rgb(255, 90, 40), rgb(255, 40, 90), rgb(120, 30, 160), rgb(255, 150, 60))",
  ]),
  code("Cotton candy", [
    "# Soft pink, lilac and sky blue",
    "color = palette(i / n + t / 16, rgb(255, 120, 190), rgb(180, 130, 255), rgb(110, 200, 255), rgb(230, 170, 255))",
  ]),
  code("Violet swell", [
    "# One wave of light goes around",
    "x = wave(5, 0 - i / n)",
    "hue = 285 - 40 * x",
    "sat = 90 - 25 * x",
    "bright = 8 + 88 * x^2",
  ]),
  code("Northern sky", [
    "# Green curtains that lean into violet",
    "a = wave(9, i / n)",
    "b = wave(13, 0 - 2 * i / n)",
    "hue = 140 + 130 * a * b",
    "sat = 85",
    "bright = 14 + 76 * smooth(0.1, 0.9, (a + b) / 2)",
  ]),
  visual("Slow sunrise", [stop(12, 100, 2, 90), stop(20, 95, 25, 120), stop(30, 80, 60, 150), stop(38, 45, 100, 240, { hold: 100 })], {
    repeat: 1,
  }),
  visual("Wind down", [stop(32, 65, 70, 240), stop(24, 85, 40, 240), stop(14, 100, 15, 240), stop(8, 100, 2, 60, { hold: 100 })], {
    repeat: 1,
  }),
  list("Rainbow river", "melk", 30, 60, [1, 39]),
  list("Blue comets", "melk", 65, 12, mixOf("Tail", ["Blue", "Cyan", "Purple"], "both")),
  list("Sunset trails", "melk", 65, 12, mixOf("Tail", ["Red", "Yellow", "Purple"], "forward")),
  list("Night runner", "melk", SMOOTH_SPEED, 12, mixOf("Run", ["Blue", "Purple", "Cyan"], "both")),
  list("Hot pursuit", "melk", SMOOTH_SPEED, 12, mixOf("Run", ["Red", "Yellow"], "both")),
  list("Glacier", "melk", SMOOTH_SPEED, 20, mixOf("On white", ["Cyan", "Blue"], "both")),
  list("Violet current", "melk", SMOOTH_SPEED, 20, mixOf("On white", ["Purple", "Blue"], "forward")),
  list("Candy ribbons", "melk", SMOOTH_SPEED, 16, mixOf("White on it", ["Purple", "Red", "Cyan"], "forward")),
  list("Rolling water", "melk", SMOOTH_SPEED, 25, [47, 51, 53]),
  list("Forest stream", "melk", SMOOTH_SPEED, 25, [45, 49, 47]),
  list("Gliding dots", "melk", SMOOTH_SPEED, 15, [125, 123, 119, 117]),
  list("Color tide", "melk", SMOOTH_SPEED, 30, [83, 85, 87]),
  list("Fireside evening", "hue", 40, 120, [2, 1, 13]),
  list("Under the sea", "hue", 40, 90, [14, 12, 11]),
];

/** The effect gives every LED a color of its own. */
export const runsAlong = (effect: CustomEffect) => effect.kind === "code" && /\b[in]\b/.test(effect.code.replace(/#.*/g, ""));
