/** How the app looks. Kept apart from the other settings because the tray menu has no access to those. */
export type Appearance = {
  theme: "system" | "dark" | "black" | "light";
  /** A CSS color, or "light" to follow the lights. */
  accent: string;
  /** Strength of the colored background, 0 to 100. */
  glow: number;
  motion: "full" | "less";
};

const bright = matchMedia("(prefers-color-scheme: light)");
let last: Appearance | undefined;
bright.addEventListener("change", () => last && applyAppearance(last));

export function applyAppearance(look: Appearance) {
  last = look;
  const { dataset, style } = document.documentElement;
  dataset.theme = look.theme === "system" ? (bright.matches ? "light" : "dark") : look.theme;
  dataset.motion = look.motion;
  style.setProperty("--glow-strength", String(look.glow / 60));
}
