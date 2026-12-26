import {
  Blend,
  ChevronsLeft,
  ChevronsRight,
  Droplets,
  Flame,
  FlameKindling,
  Gem,
  Grid3x3,
  Orbit,
  Pyramid,
  Rainbow,
  Sparkles,
  Sun,
  Sunrise,
  Sunset,
  Theater,
  WandSparkles,
  Waves,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { findCustom } from "./custom.ts";
import type { Light } from "./lights.ts";
import { MELK } from "./melk.ts";

export type EffectGroup = {
  name: string;
  icon: LucideIcon;
  effects: { id: number; name: string; icon?: LucideIcon }[];
};

const HUE: Record<number, [string, LucideIcon]> = {
  1: ["Candle", Flame],
  2: ["Fireplace", FlameKindling],
  3: ["Prism", Pyramid],
  9: ["Sunrise", Sunrise],
  10: ["Sparkle", Sparkles],
  11: ["Opal", Gem],
  12: ["Glisten", Droplets],
  13: ["Sunset", Sunset],
  14: ["Underwater", Waves],
  15: ["Cosmos", Orbit],
  16: ["Sunbeam", Sun],
  17: ["Enchant", WandSparkles],
};

const MELK_ICONS: Record<string, LucideIcon> = {
  ...{ Rainbow, Shift: Blend, Tail: Orbit, Water: Droplets, Curtain: Theater, Race: ChevronsRight, Wave: Waves },
  ...{ Run: ChevronsRight, "Run back": ChevronsLeft, Flow: Waves, Flush: Grid3x3, Jump: Zap, Strobe: Zap, Fade: Blend },
};

const COLORS = ["Red", "Green", "Blue", "Yellow", "Cyan", "Magenta", "White"];
const each = (kind: string) => COLORS.map((color) => `${color} ${kind}`);
const PAIRS = ["Red and green", "Red and blue", "Green and blue"];

/** Names in the order each controller counts its effects. */
const NAMED: Record<string, string[]> = {
  classic: [
    ...["RGB jump", "Color jump", "RGB fade", "Color fade"],
    ...[...each("fade"), ...PAIRS, "Color strobe", ...each("strobe")],
  ],
  triones: ["Color fade", ...each("fade"), ...PAIRS, "Color strobe", ...each("strobe"), "Color jump"],
  bj: [
    ...["Color loop", ...each("fade"), ...PAIRS, "Rainbow fade", "Color strobe", ...each("strobe")],
    ...["Color jump", "RGB jump"],
  ],
  banlanx: [
    ...["Rainbow", "Rainbow stars", "Twinkle", "Fire", "Stacking", "Comet", "Wave", "Chase"],
    ...["Red, blue, white", "Green, yellow, white", "Red, green, white", "Red, yellow", "Red, white"],
    ...["Green, white", "Gradient", "Wipe", "Breath", "Color comet wipe", "Comet wipe", "Dot wipe"],
    ...["Color meteors", "Meteors", "Color dots", "Color blocks"],
  ],
  dmrrba: [
    ...["Flash", "RGB fade", "Rainbow fade", "RGB jump", "Rainbow jump", "Breath", "Colt", "Candle"],
    "Ambulance",
  ],
};

export function effectGroups({ modes, effects }: Pick<Light, "modes" | "effects">): EffectGroup[] {
  if (modes === "melk") {
    return Object.entries(MELK).map(([name, all]) => ({
      ...{ name, icon: MELK_ICONS[name] ?? Sparkles },
      effects: Object.entries(all).map(([id, name]) => ({ id: Number(id), name })),
    }));
  }
  if (!effects.length) return [];
  const list = effects.map((id, index) => {
    if (modes === "hue") return { id, name: HUE[id]?.[0] ?? `Effect ${id}`, icon: HUE[id]?.[1] ?? Sparkles };
    return { id, name: NAMED[modes]?.[index] ?? `Pattern ${index + 1}` };
  });
  return [{ name: "Built in", icon: Sparkles, effects: list }];
}

export const effectName = (light: Light) =>
  (findCustom(light.custom, light.modes)?.name ||
  effectGroups(light)
    .flatMap((group) => group.effects)
    .find(({ id }) => id === light.effect)?.name) ?? "Effect";
