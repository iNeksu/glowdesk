import { useEffect, useRef } from "react";
import type { CustomEffect } from "./engine.ts";
import { paceOf } from "./engine.ts";
import { placeOf, type Light } from "./lights.ts";
import { colorsAt, gradient } from "./live.ts";
import { artOf } from "./Preview.tsx";
import { getSettings } from "./settings.ts";

/** Matches the number of gaps in .screen-leds. */
const LEDS = 24;

/** A picture of the light while it plays an effect: the one that runs, or one the pointer is on. */
export default function EffectScreen({ effect, light, playing }: { effect?: CustomEffect; light: Light; playing: boolean }) {
  const screen = useRef<HTMLDivElement>(null);
  const latest = useRef(light);
  latest.current = light;

  useEffect(() => {
    if (!effect || effect.kind === "list") return screen.current!.style.setProperty("--art", effect ? artOf(effect) : "none");
    let [t, last, drawn] = [0, performance.now(), 0];
    let frame = requestAnimationFrame(function draw(now) {
      frame = requestAnimationFrame(draw);
      if (now - drawn < (getSettings().motion === "less" ? 1000 : 30)) return;
      drawn = now;
      const light = latest.current;
      t += ((now - last) / 1000) * paceOf(light.speed);
      last = now;
      // The one that runs keeps step with the real light.
      const place = playing ? placeOf(light) : { t, i: 0, n: 1 };
      const colors = colorsAt(effect, place, (light.points ?? 1) > 1 ? LEDS : 1);
      screen.current!.style.setProperty("--art", gradient(colors, "to right"));
    });
    return () => cancelAnimationFrame(frame);
  }, [effect, playing]);

  return (
    <div ref={screen} className="screen" data-bulb={light.kind === "hue"} data-moving={effect?.kind === "list"}>
      <div className="screen-glow" aria-hidden="true" />
      <div className="screen-leds" aria-hidden="true" />
      <p>
        {effect ? (
          <>
            <strong>{effect.name}</strong>
            {playing ? "Playing now" : "Preview, click to play"}
          </>
        ) : (
          "Point at an effect to see it here"
        )}
      </p>
    </div>
  );
}
