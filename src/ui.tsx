import { Bluetooth, Cpu, Lightbulb, Spline, X } from "lucide-react";
import { useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import Live from "./Live.tsx";
import type { Kind, Light } from "./lights.ts";
import { swatch } from "./swatch.ts";
import { Toggle } from "./Toggle.tsx";

export { swatch, Toggle };

export const css = (vars: Record<string, string | number>) => vars as CSSProperties;

export const percent = (level: number) => Math.max(1, Math.round((level / 254) * 100));

export const isOn = (light: Light) => light.status === "ready" && light.on;

export const KIND_ICONS = { hue: Lightbulb, strip: Spline, pc: Cpu };
export const KindIcon = ({ kind, known = true }: { kind: Kind; known?: boolean }) => {
  const Icon = known ? KIND_ICONS[kind] : Bluetooth;
  return <Icon aria-hidden="true" />;
};

/** A light's icon inside a ring that shows its brightness, or that it is connecting. */
export function Orb({ light, busy, children }: { light?: Light; busy?: boolean; children: ReactNode }) {
  const lit = light && isOn(light);
  return (
    <Live as="span" lights={light ? [light] : []} className={`orb ${lit ? "lit" : ""} ${busy ? "busy" : ""}`} style={css({ "--level": `${lit ? percent(light.brightness) : 0}%` })}>
      <svg viewBox="0 0 36 36" aria-hidden="true" className="orb-ring">
        <circle cx="18" cy="18" r="16.5" pathLength="100" />
        {busy && <circle cx="18" cy="18" r="16.5" pathLength="100" className="orb-wait" strokeDasharray="28 200" />}
      </svg>
      {children}
    </Live>
  );
}

/** Shows that an effect is playing. */
export const Bars = ({ title }: { title?: string }) => (
  <span className="bars" aria-hidden="true" title={title}>
    <i />
    <i />
    <i />
  </span>
);

type SliderProps = {
  label: string;
  icon: ReactNode;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  /** The value in words. */
  text?: string;
  /** A CSS background for the track, instead of a filled bar. */
  track?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
};

/** Without other limits, a level from 1 to 254 that is shown as a percentage. */
export const Slider = ({
  label,
  icon,
  value,
  min = 1,
  max = 254,
  step = 1,
  text = `${percent(value)}%`,
  track,
  disabled,
  onChange,
}: SliderProps) => (
  <label className="slider-row">
    {icon}
    <span>{label}</span>
    <input
      type="range"
      aria-label={label}
      aria-valuetext={text}
      style={css({ "--fill": `${((value - min) / (max - min)) * 100}%`, ...(track && { "--track": track }) })}
      {...{ min, max, step, value, disabled }}
      onChange={(event) => onChange(event.target.valueAsNumber)}
    />
    <output>{text}</output>
  </label>
);

type ReplaceProps = { name: string; children: ReactNode; onReplace: () => void; onCancel: () => void };
/** Asks before something with the same name is overwritten. */
export const Replace = ({ name, children, onReplace, onCancel }: ReplaceProps) => (
  <div
    role="group"
    aria-label={`Replace ${name}?`}
    className="confirm calm"
    onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      // Otherwise it would close the window around it too.
      event.preventDefault();
      event.nativeEvent.stopImmediatePropagation();
      event.stopPropagation();
      onCancel();
    }}
  >
    <strong>Replace {name}?</strong>
    <p>{children}</p>
    <button type="button" autoFocus onClick={onCancel}>
      Cancel
    </button>
    <button type="button" className="go" onClick={onReplace}>
      Replace
    </button>
  </div>
);

type Toast = { id: number; text: string; undo?: () => void };
let toasts: Toast[] = [];
let lastId = 0;
const listeners = new Set<() => void>();
const setToasts = (next: Toast[]) => {
  toasts = next;
  listeners.forEach((notify) => notify());
};
const dismiss = (id: number) => setToasts(toasts.filter((toast) => toast.id !== id));

export function toast(text: string, undo?: () => void) {
  const id = ++lastId;
  setToasts([...toasts.slice(-2), { id, text, undo }]);
  setTimeout(() => dismiss(id), 6000);
}

export function Toasts() {
  const list = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => toasts,
  );
  return (
    <div role="status" className="toasts">
      {list.map(({ id, text, undo }) => (
        <div key={id} className="toast">
          <span>{text}</span>
          {undo && (
            <button
              type="button"
              className="link"
              onClick={() => {
                undo();
                dismiss(id);
              }}
            >
              Undo
            </button>
          )}
          <button type="button" aria-label="Dismiss" className="icon-button" onClick={() => dismiss(id)}>
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}
