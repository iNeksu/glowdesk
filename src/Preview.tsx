import { useEffect, useMemo, useRef } from "react";
import { toRgb } from "./color.ts";
import { colorsOf, MIX_COLORS, type MixColor } from "./mix.ts";
import { colorsOfList } from "./live.ts";
import { compile, paceOf, roundOf, type CustomEffect, type ListEffect } from "./engine.ts";

const rgb = (color: number[]) => `rgb(${color.map((v) => Math.round(v * 255)).join(" ")})`;
const RAINBOW: MixColor[] = ["Red", "Yellow", "Green", "Cyan", "Blue", "Purple"];

/** The main colors of the built-in effects in a list, with channels from 0 to 1. */
export function listColors({ modes, items }: ListEffect) {
  const effects = items.map(({ effect }) => effect);
  if (modes !== "melk") return colorsOfList(modes, effects).map((color) => color.match(/\d+/g)!.map((v) => Number(v) / 255));
  const found = colorsOf(effects);
  return (found.length ? found : RAINBOW).map((color) => (color === "White" ? [1, 1, 1] : toRgb({ hue: MIX_COLORS[color], saturation: 90 })));
}

/** The same as a CSS gradient. It ends where it starts, so that it can run in a loop. */
export function artOf(effect: ListEffect) {
  const colors = listColors(effect).map(rgb);
  return `linear-gradient(to right, ${[...colors, colors[0]].join(", ")})`;
}

const WIDTH = 360;

/** Shows one round of the effect with a moving marker, and what the lights look like at that moment. */
export default function Preview({ effect, speed, points = 1 }: { effect: CustomEffect; speed: number; points?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const marker = useRef<HTMLElement>(null);
  const lamps = useRef<HTMLDivElement>(null);
  const place = useRef(0);
  const count = points > 1 ? 24 : effect.spread ? 3 : 1;
  const sampler = useMemo(() => compile(effect), [effect]);
  const round = roundOf(effect);

  useEffect(() => {
    const context = canvas.current!.getContext("2d")!;
    for (let x = 0; x < WIDTH; x++) {
      context.fillStyle = rgb(sampler((x / WIDTH) * round));
      context.fillRect(x, 0, 1, 1);
    }
  }, [sampler, round]);

  useEffect(() => {
    let last = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      place.current += ((now - last) / 1000) * paceOf(speed);
      last = now;
      marker.current!.style.left = `${((place.current % round) / round) * 100}%`;
      [...lamps.current!.children].forEach((lamp, i) =>
        (lamp as HTMLElement).style.setProperty("--tint", rgb(sampler(place.current, i, count))),
      );
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [sampler, round, speed, count]);

  return (
    <div className="preview" role="img" aria-label="Preview of the effect">
      <div ref={lamps} className="preview-lamps" data-leds={points > 1}>
        {Array.from({ length: count }, (_, i) => (
          <i key={i} />
        ))}
      </div>
      <div className="preview-round">
        <canvas ref={canvas} width={WIDTH} height={1} />
        <i ref={marker} />
      </div>
    </div>
  );
}
