import { invoke } from "@tauri-apps/api/core";
import { AppWindow, DoorOpen, Lock, LockOpen, MonitorPlay, Moon, Play, Plus, Sunrise, Timer, Trash2, X, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { ActionPicker, LightPicker } from "./Pickers.tsx";
import { run } from "./rules.ts";
import { changeSettings, type Rule } from "./settings.ts";
import { toast, Toggle } from "./ui.tsx";

const WHEN: Record<Rule["when"], { label: string; icon: LucideIcon }> = {
  time: { label: "At a time", icon: Timer },
  lock: { label: "When I lock the computer", icon: Lock },
  unlock: { label: "When I unlock it", icon: LockOpen },
  open: { label: "When a program opens", icon: AppWindow },
  close: { label: "When a program closes", icon: X },
};
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const MINUTES = { 0: "At once", 1: "Over 1 minute", 5: "Over 5 minutes", 15: "Over 15 minutes", 30: "Over 30 minutes", 60: "Over an hour" };

const rule = (changes: Partial<Rule>): Rule => ({
  ...{ id: crypto.randomUUID(), on: true, when: "time", at: "18:00", days: WEEK, app: "" },
  ...{ action: "on", lights: "all", minutes: 0, ...changes },
});
const READY: { label: string; help: string; icon: LucideIcon; rules: () => Rule[] }[] = [
  {
    ...{ label: "Wake me up", help: "Workdays at 7:00, slowly from dim to warm white", icon: Sunrise },
    rules: () => [rule({ at: "07:00", days: [1, 2, 3, 4, 5], action: "color:Warm white", minutes: 30 })],
  },
  {
    ...{ label: "Wind down", help: "Every day at 23:00, down to a dim light", icon: Moon },
    rules: () => [rule({ at: "23:00", action: "scene:dimmed", lights: "lit", minutes: 15 })],
  },
  {
    ...{ label: "Step away", help: "Off when the screen locks, back when you return", icon: DoorOpen },
    rules: () => [rule({ when: "lock", action: "off" }), rule({ when: "unlock", action: "back" })],
  },
  {
    ...{ label: "Game or film", help: "Screen colors while a program is open", icon: MonitorPlay },
    rules: () => [rule({ when: "open", action: "screen" }), rule({ when: "close", action: "back" })],
  },
];

export default function Automations({ rules }: { rules: Rule[] }) {
  const store = (next: Rule[]) => changeSettings({ rules: next });
  const set = (id: string, changes: Partial<Rule>) =>
    store(
      rules.map((old) => {
        if (old.id === id) return { ...old, ...changes };
        // Rules for opening and closing come in pairs, so the other one gets the program too.
        return changes.app && !old.app && (old.when === "open" || old.when === "close") ? { ...old, app: changes.app } : old;
      }),
    );
  function remove({ id }: Rule) {
    store(rules.filter((old) => old.id !== id));
    toast("Deleted the automation", () => store(rules));
  }

  return (
    <div className="rules">
      <p className="hint">They run while Glowdesk is open, also next to the clock. A sleeping computer cannot change the lights.</p>
      <ul>
        {rules.map((one) => (
          <RuleRow key={one.id} rule={one} onChange={(changes) => set(one.id, changes)} onRemove={() => remove(one)} />
        ))}
      </ul>
      <h3>Add one</h3>
      <div className="rule-ideas">
        {READY.map(({ label, help, icon: Icon, rules: make }) => (
          <button key={label} type="button" onClick={() => store([...rules, ...make()])}>
            <Icon aria-hidden="true" />
            <span>
              {label}
              <small>{help}</small>
            </span>
          </button>
        ))}
        <button type="button" onClick={() => store([...rules, rule({})])}>
          <Plus aria-hidden="true" />
          <span>
            Something else
            <small>Start from an empty one</small>
          </span>
        </button>
      </div>
    </div>
  );
}

type RowProps = { rule: Rule; onChange: (changes: Partial<Rule>) => void; onRemove: () => void };
function RuleRow({ rule: { on, when, at, days, app, action, lights, minutes }, onChange, onRemove }: RowProps) {
  const Icon = WHEN[when].icon;
  const aboutApp = when === "open" || when === "close";
  const returns = when === "unlock" || when === "close";
  const instant = action === "none" || action === "back";
  return (
    <li className="rule" data-off={!on}>
      <Icon aria-hidden="true" />
      <div>
        <div className="rule-line">
          <select
            aria-label="When"
            className="field"
            value={when}
            onChange={({ target }) => {
              const next = target.value as Rule["when"];
              const lost = action === "back" && next !== "unlock" && next !== "close";
              onChange({ when: next, ...(lost && { action: "on" }) });
            }}
          >
            {(Object.keys(WHEN) as Rule["when"][]).map((key) => (
              <option key={key} value={key}>
                {WHEN[key].label}
              </option>
            ))}
          </select>
          {when === "time" && (
            <>
              <input type="time" required aria-label="Time" className="field" value={at} onChange={({ target }) => target.value && onChange({ at: target.value })} />
              <div role="group" aria-label="Days" className="days">
                {WEEK.map((day) => (
                  <button
                    key={day}
                    type="button"
                    title={DAYS[day]}
                    aria-label={DAYS[day]}
                    aria-pressed={days.includes(day)}
                    onClick={() => onChange({ days: days.includes(day) ? days.filter((other) => other !== day) : [...days, day] })}
                  >
                    {DAYS[day].slice(0, 2)}
                  </button>
                ))}
              </div>
            </>
          )}
          {aboutApp && <AppPicker value={app} onChange={(app) => onChange({ app })} />}
        </div>
        <div className="rule-line">
          <ActionPicker label="What to do" value={action} back={returns} onChange={(action) => onChange({ action })} />
          <LightPicker lit label="Which lights" value={lights} onChange={(lights) => onChange({ lights })} />
          <select
            aria-label="How fast"
            className="field"
            value={instant ? 0 : minutes}
            disabled={instant}
            onChange={({ target }) => onChange({ minutes: Number(target.value) })}
          >
            {Object.entries(MINUTES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {when === "time" && !days.length && <p className="hint">Pick at least one day, or it never runs.</p>}
        {aboutApp && !app && <p className="hint">Pick a program. The list shows the ones that are open right now.</p>}
      </div>
      <div className="rule-tools">
        <Toggle label="Use this automation" on={on} onChange={(on) => onChange({ on })} />
        <button type="button" aria-label="Try it now" title="Try it now, without the wait" disabled={instant} onClick={() => run({ action, lights, minutes: 0 })} className="icon-button">
          <Play />
        </button>
        <button type="button" aria-label="Delete" title="Delete" onClick={onRemove} className="icon-button">
          <Trash2 />
        </button>
      </div>
    </li>
  );
}

const nameOf = (app: string) => app.replace(/\.exe$/i, "");
function AppPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [open, setOpen] = useState<string[]>([]);
  // Asks each time, because the program may have been opened only now.
  const look = () => void invoke<string[]>("open_apps").then((list) => setOpen(list ?? []), () => {});
  return (
    <select aria-label="Program" className="field" value={value} onPointerEnter={look} onFocus={look} onChange={({ target }) => onChange(target.value)}>
      {!value && <option value="">Choose a program</option>}
      {value && !open.includes(value) && <option value={value}>{nameOf(value)}</option>}
      {open.map((app) => (
        <option key={app} value={app}>
          {nameOf(app)}
        </option>
      ))}
    </select>
  );
}
