/** What code in an effect can use, for the help and the buttons in the editor. */
export const REFERENCE: { title: string; entries: [example: string, meaning: string][] }[] = [
  {
    title: "What you set",
    entries: [
      ["hue = 200", "The color from 0 to 360. 0 is red, 120 green, 240 blue."],
      ["sat = 100", "Color strength from 0 (white) to 100."],
      ["bright = 100", "Brightness from 0 to 100, as a share of the Brightness slider."],
      ["color = rgb(255, 120, 0)", "Sets the color directly and replaces the three above."],
    ],
  },
  {
    title: "What you get",
    entries: [
      ["t", "Seconds since the effect started. The Speed slider makes it run faster or slower."],
      ["i", "This light's number when several play the effect. The first is 0. On gear with single LEDs, they count as 24 lights."],
      ["n", "How many lights play it."],
      ["pi", "3.14159"],
    ],
  },
  {
    title: "Movement",
    entries: [
      ["wave(4)", "Goes smoothly from 0 to 1 and back every 4 seconds. A second value from 0 to 1 shifts it."],
      ["tri(4)", "The same in straight lines."],
      ["saw(4)", "Climbs from 0 to 1 every 4 seconds, then starts over."],
      ["square(4, 0, 0.5)", "1 for the first half of every 4 seconds, then 0. The last value is the share."],
      ["heart(1.4)", "Two beats and a rest every 1.4 seconds."],
      ["noise(t / 3)", "Wanders between 0 and 1 and never repeats. Divide t by more to slow it down."],
      ["random(floor(t))", "A new value from 0 to 1 for every whole number."],
    ],
  },
  {
    title: "Color",
    entries: [
      ["hsv(200, 90, 80)", "A color from hue, strength and brightness."],
      ["rgb(255, 120, 0)", "A color from red, green and blue, each up to 255."],
      ["kelvin(2700)", "A white between 1000 K and 10000 K."],
      ["palette(t / 20, hsv(200, 90, 80), hsv(300, 90, 80))", "Glides through up to 12 colors and back to the first as the first value goes from 0 to 1."],
      ["mix(10, 60, wave(5))", "Blends two numbers or two colors. The last value says how far."],
    ],
  },
  {
    title: "Shaping",
    entries: [
      ["smooth(0, 4, t)", "Rises softly from 0 to 1 while the last value goes from the first to the second."],
      ["clamp(t, 0, 1)", "Keeps a value between two others."],
      ["min(1, t)", "The smallest value. max gives the largest."],
      ["max(0, t)", "The largest value."],
      ["mod(t, 5)", "What is left after dividing. t % 5 does the same."],
      ["pow(t, 2)", "A power. t ^ 2 does the same."],
      ["abs(t)", "Removes the minus sign."],
      ["floor(t)", "Rounds down."],
      ["ceil(t)", "Rounds up."],
      ["round(t)", "Rounds to the nearest whole number."],
      ["fract(t)", "The part after the decimal point."],
      ["sqrt(t)", "Square root."],
      ["exp(t)", "e to a power."],
      ["log(t + 1)", "Natural logarithm."],
      ["sin(t)", "Sine, from -1 to 1. wave is usually easier."],
      ["cos(t)", "Cosine."],
    ],
  },
];
