import { act } from "./actions.ts";
import { all, change, find, onLights, type Light, type Look } from "./lights.ts";
import { capture } from "./scenes.ts";
import { getSettings, type Rule } from "./settings.ts";

/** What Rust notices about the computer. `app` is the file name of a program in lowercase. */
export type Seen = { when: Rule["when"]; app: string };

/** After a sleep of the computer, a time that passed longer ago than this is skipped. */
const LATE_MS = 5 * 60_000;

/** Whether the time of a rule came after `from` and by `now`. */
export function isDue({ on, when, at, days }: Rule, from: number, now: number) {
  if (!on || when !== "time") return false;
  const [hours, minutes] = at.split(":").map(Number);
  // Yesterday too, for a time just before midnight.
  return [0, 1].some((ago) => {
    const time = new Date(now);
    time.setDate(time.getDate() - ago);
    time.setHours(hours, minutes, 0, 0);
    return time.getTime() > Math.max(from, now - LATE_MS) && time.getTime() <= now && days.includes(time.getDay());
  });
}

const aboutApps = ({ when }: Pick<Rule, "when">) => when === "open" || when === "close";
export const matches = (rule: Rule, { when, app }: Seen) =>
  rule.on && rule.when === when && (!aboutApps(rule) || rule.app.toLowerCase() === app);

/** What Rust has to look out for. */
export function toWatch(rules: Rule[]) {
  const active = rules.filter(({ on, when }) => on && when !== "time");
  const apps = active.filter(aboutApps).map(({ app }) => app.toLowerCase());
  return { on: active.length > 0, apps: [...new Set(apps)].filter(Boolean) };
}

const targetsOf = ({ lights }: Pick<Rule, "lights">) =>
  all().filter(({ id, on, status }) => status === "ready" && (lights === "all" || id === lights || (lights === "lit" && on)));

/** The lights from before the screen was locked or a program was opened. */
const before = new Map<string, Record<string, Look>>();
const keyOf = ({ when, app }: Seen) => (when === "lock" || when === "unlock" ? "lock" : app);

export function onSeen(seen: Seen) {
  const rules = getSettings().rules.filter((rule) => matches(rule, seen));
  const key = keyOf(seen);
  if ((seen.when === "lock" || seen.when === "open") && rules.length)
    before.set(key, capture(all().filter(({ status }) => status === "ready")));
  for (const rule of rules) {
    if (rule.action !== "back") run(rule);
    else for (const { id } of targetsOf(rule)) if (before.get(key)?.[id]) change(id, before.get(key)![id]);
  }
  if (seen.when === "unlock" || seen.when === "close") before.delete(key);
}

let checked = Date.now();
export function checkTimes() {
  const [from, now] = [checked, Date.now()];
  checked = now;
  for (const rule of getSettings().rules) if (isDue(rule, from, now)) run(rule);
}

type Fade = { start: number; ms: number; from: number; to: number; last: number; off: boolean; mirek?: [from: number, to: number] };
const fades = new Map<string, Fade>();
/** Lights that faded out, with the brightness they get back when someone turns them on. */
const faded = new Map<string, number>();
let timer: ReturnType<typeof setInterval> | undefined;

/** Does what the rule says, at once or over some minutes. */
export function run(rule: Pick<Rule, "action" | "lights" | "minutes">) {
  const { action, lights, minutes } = rule;
  const earlier = targetsOf(rule);
  earlier.forEach(({ id }) => fades.delete(id));
  if (!minutes) return act(action, lights);

  const begin = (id: string, from: number, to: number, more: Partial<Fade> = {}) =>
    fades.set(id, { ...{ start: Date.now(), ms: minutes * 60_000, from, to, last: from, off: false }, ...more });
  if (action === "off") for (const { id, on, brightness } of earlier) on && begin(id, brightness, 1, { off: true });
  else {
    act(action, lights);
    for (const { id, on, brightness } of earlier) {
      const light = find(id)!;
      const from = on ? brightness : 1;
      if (!light.on || (on && from === light.brightness)) continue;
      // Like a sunrise, white starts out as warm as the light can.
      const warm = !on && light.mode === "white" ? light.mirekRange[1] : undefined;
      begin(id, from, light.brightness, { mirek: warm ? [warm, light.mirek] : undefined });
      // Goes out together with the change above, so the light never jumps to full.
      change(id, { brightness: from, ...(warm && { mirek: warm }) });
    }
  }
  timer ??= setInterval(step, 1000);
}

function step() {
  for (const [id, fade] of fades) {
    const light = find(id);
    // Someone changed the light by hand, so it is theirs again.
    if (!light?.on || Math.abs(light.brightness - fade.last) > 2) {
      fades.delete(id);
      continue;
    }
    if (light.status !== "ready") continue;
    const part = Math.min(1, (Date.now() - fade.start) / fade.ms);
    const between = ([from, to]: [number, number]) => Math.round(from + (to - from) * part);
    const brightness = between([fade.from, fade.to]);
    const mirek = fade.mirek && light.mode === "white" ? between(fade.mirek) : light.mirek;
    if (part === 1) fades.delete(id);
    if (part === 1 && fade.off) {
      faded.set(id, fade.from);
      change(id, { on: false });
    } else if (brightness !== fade.last || mirek !== light.mirek) {
      fade.last = brightness;
      change(id, { brightness, ...(mirek !== light.mirek && { mirek }) });
    }
  }
  if (!fades.size) {
    clearInterval(timer);
    timer = undefined;
  }
}

onLights(() => {
  for (const [id, brightness] of faded) {
    const light: Light | undefined = find(id);
    if (light && !light.on) continue;
    faded.delete(id);
    if (light && light.brightness <= 2) change(id, { brightness });
  }
});
