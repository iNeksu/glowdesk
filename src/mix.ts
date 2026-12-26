import { MELK } from "./melk.ts";

export const MIX_COLORS = { Red: 0, Yellow: 55, Green: 120, Cyan: 185, Blue: 230, Purple: 285, White: -1 };
export type MixColor = keyof typeof MIX_COLORS;
export const DIRECTIONS = { forward: "Forward", back: "Back", both: "Both ways" };
export type Direction = keyof typeof DIRECTIONS;

/** At a lower speed a MELK-OA21 moves in steps that the eye can see. Tails are smooth from 60%. */
export const SMOOTH_SPEED = 80;

/** The names of a movement in one color, there and back. */
const STYLES = {
  Tail: (color: string) => [`${color} tail`, `${color} tail back`],
  Run: (color: string) => [`${color} running`, `${color} run back`],
  "On white": (color: string) => [`White, ${color.toLowerCase()}, white flow`, `White, ${color.toLowerCase()}, white flow back`],
  "White on it": (color: string) => [`${color}, white, ${color.toLowerCase()} flow`, `${color}, white, ${color.toLowerCase()} flow back`],
  Marquee: (color: string) => [`${color} marquee`],
  Curtain: (color: string) => [`${color} open`, `${color} close`],
};
export type Style = keyof typeof STYLES;
export const STYLE_NAMES = Object.keys(STYLES) as Style[];

const ids = new Map(Object.values(MELK).flatMap((group) => Object.entries(group).map(([id, name]) => [name, Number(id)] as const)));

/** The strip's modes that show this movement in each color. Leaves out what the strip does not have. */
export function mixOf(style: Style, colors: MixColor[], direction: Direction) {
  return colors.flatMap((color) => {
    const [there, back = there] = STYLES[style](color);
    const names = direction === "both" && back !== there ? [there, back] : [direction === "back" ? back : there];
    return names.flatMap((name) => ids.get(name) ?? []);
  });
}

const names = new Map([...ids].map(([name, id]) => [id, name.toLowerCase()]));

/** The colors in the names of these modes, or nothing for a rainbow. */
export const colorsOf = (effects: number[]) =>
  (Object.keys(MIX_COLORS) as MixColor[]).filter((color) => effects.some((id) => names.get(id)?.includes(color.toLowerCase())));
