import { useLayoutEffect, useRef, type HTMLAttributes } from "react";
import type { Light } from "./lights.ts";
import { accentOf, colorsNow, gradient, softColors } from "./live.ts";
import { getSettings } from "./settings.ts";

const EVERY_MS = 100;
const painters = new Set<(tick: number) => void>();
let tick = 0;
setInterval(() => {
  if (document.hidden) return;
  tick++;
  painters.forEach((paint) => paint(tick));
}, EVERY_MS);

type Props = HTMLAttributes<HTMLElement> & {
  as?: "div" | "li" | "span";
  /** Shows the colors of all of these next to each other. */
  lights: Light[];
  /** Shown while `lights` is empty. */
  idle?: string;
  /** Paint on every such tick. The whole window repaints less often than an icon. */
  every?: number;
};

/**
 * Keeps the light's present colors in `--art`, a gradient along the LEDs. `--tint` is one color for controls.
 * `--soft-1` to `--soft-3` are for the background and keep their last value while the light is dark.
 * It writes to the element itself, because rendering ten times a second would be slow.
 */
export default function Live({ as: Tag = "div", lights, idle = "rgb(148 156 176)", every = 1, ...props }: Props) {
  const element = useRef<HTMLElement>(null);
  const paint = useRef(() => {});
  paint.current = () => {
    const colors = lights.length ? lights.flatMap(colorsNow) : [idle];
    const { style } = element.current!;
    const art = gradient(colors);
    if (style.getPropertyValue("--art") === art) return;
    style.setProperty("--art", art);
    style.setProperty("--tint", accentOf(colors));
    softColors(colors)?.forEach((color, index) => style.setProperty(`--soft-${index + 1}`, color));
  };
  useLayoutEffect(() => paint.current());
  useLayoutEffect(() => {
    // Less motion still shows the right colors, only without following every step.
    const run = (tick: number) => tick % (getSettings().motion === "less" ? 30 : every) === 0 && paint.current();
    painters.add(run);
    return () => void painters.delete(run);
  }, [every]);
  return <Tag ref={element as never} {...props} />;
}
