import { useLayoutEffect, useRef } from "react";
import { roundOf, type CustomEffect } from "./engine.ts";
import { samplerOf } from "./live.ts";
import { mixColors } from "./math.ts";
import { listColors } from "./Preview.tsx";

const [WIDTH, HEIGHT] = [48, 24];
/** Moments from the lamp to the farthest corner. */
const RINGS = 28;
const pictures = { along: new WeakMap<CustomEffect, ImageData>(), rings: new WeakMap<CustomEffect, ImageData>() };

/** A color for each spot of the picture, from 0 to 1 across and down. */
function painterOf(effect: CustomEffect, along: boolean): (x: number, y: number) => number[] {
  const colors = effect.kind === "list" ? listColors(effect) : [];
  const inList = (at: number) => {
    const index = Math.floor(at * colors.length);
    return mixColors(colors[index % colors.length], colors[(index + 1) % colors.length], at * colors.length - index);
  };
  const sampler = samplerOf(effect);
  // LEDs from left to right and time from top to bottom, so movement leaves a trail.
  if (along) return (x, y) => (colors.length ? inList(x * 0.7 + y * 0.45) : sampler(2 + y * 5, x * 23, 24));
  // A lamp at the lower edge sends out rings. Each ring is a later moment.
  const span = Math.min(60, roundOf(effect));
  const rings = Array.from({ length: RINGS + 2 }, (_, k) => (colors.length ? inList(k / RINGS) : sampler((k / RINGS) * span)));
  return (x, y) => {
    const at = Math.min(1, Math.hypot((x - 0.5) * 1.5, (1.1 - y) * 0.75)) * RINGS;
    const ring = Math.floor(at);
    return rings[ring].map((v, channel) => v + (rings[ring + 1][channel] - v) * (at - ring));
  };
}

function pictureOf(effect: CustomEffect, along: boolean) {
  const known = pictures[along ? "along" : "rings"];
  let picture = known.get(effect);
  if (!picture) {
    const paint = painterOf(effect, along);
    const spots = Array.from({ length: WIDTH * HEIGHT }, (_, k) => paint((k % WIDTH) / (WIDTH - 1), Math.floor(k / WIDTH) / (HEIGHT - 1)));
    // Dim effects are brightened, because a nearly black picture shows nothing.
    const top = spots.reduce((most, rgb) => Math.max(most, ...rgb), 0.05);
    picture = new ImageData(WIDTH, HEIGHT);
    spots.forEach((rgb, k) => picture!.data.set([...rgb.map((v) => (v / top) ** 0.75 * 255), 255], k * 4));
    known.set(effect, picture);
  }
  return picture;
}

/** What an effect does over time in one still picture. `along` is for lights that show several colors at once. */
export default function EffectArt({ effect, along }: { effect: CustomEffect; along: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => canvas.current!.getContext("2d")!.putImageData(pictureOf(effect, along), 0, 0), [effect, along]);
  return <canvas ref={canvas} width={WIDTH} height={HEIGHT} />;
}
