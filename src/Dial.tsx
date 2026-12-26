import { Sun } from "lucide-react";
import type { KeyboardEvent, PointerEvent } from "react";
import type { Light, Look } from "./lights.ts";
import { css, percent, swatch } from "./ui.tsx";

/** Turns the wheel so red sits at the upper left. The gradient in index.css uses the same angle. */
const TURN = 20;
/** The brightness arc runs clockwise over 270 degrees and leaves a gap at the bottom. */
const ARC = "M 52.3 247.7 A 138 138 0 1 1 247.7 247.7";

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The pointer's position from the center, where 1 is the edge of the element. */
function position(event: PointerEvent, element: Element) {
  const box = element.getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * 2 - 1;
  const y = ((event.clientY - box.top) / box.height) * 2 - 1;
  return { x, y, angle: (Math.atan2(x, -y) * 180) / Math.PI };
}

type Props = { light: Light; mode: "color" | "white"; disabled: boolean; onChange: (look: Look) => void };

/** A disc that picks the color, inside an arc that sets the brightness. */
export default function Dial(props: Props) {
  return (
    <div className={`dial ${props.disabled ? "disabled" : ""}`}>
      <Arc {...props} />
      <Disc {...props} />
      <p className="reading" aria-hidden="true">
        <Sun />
        {percent(props.light.brightness)}
        <small>%</small>
      </p>
    </div>
  );
}

function Arc({ light: { brightness }, disabled, onChange }: Props) {
  const share = (brightness - 1) / 253;
  const angle = ((share * 270 - 135) * Math.PI) / 180;

  function pick(event: PointerEvent<SVGGElement>) {
    if (disabled || !(event.buttons & 1)) return;
    const { angle } = position(event, event.currentTarget.ownerSVGElement!);
    onChange({ brightness: Math.round(1 + clamp((angle + 135) / 270, 0, 1) * 253) });
  }

  function step(event: KeyboardEvent) {
    const steps: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 };
    const by = { ...steps, PageDown: -25, PageUp: 25, Home: -254, End: 254 }[event.key];
    if (disabled || !by) return;
    event.preventDefault();
    onChange({ brightness: clamp(brightness + by, 1, 254) });
  }

  return (
    <svg viewBox="0 0 300 300" className="arc">
      <path d={ARC} className="arc-track" />
      <path d={ARC} className="arc-level" pathLength="100" strokeDasharray={`${share * 100} 200`} />
      <g
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label="Brightness"
        aria-disabled={disabled}
        aria-valuemin={1}
        aria-valuemax={100}
        aria-valuenow={percent(brightness)}
        aria-valuetext={`${percent(brightness)}%`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          pick(event);
        }}
        onPointerMove={pick}
        onKeyDown={step}
      >
        <path d={ARC} className="arc-hit" />
        <circle cx={150 + 138 * Math.sin(angle)} cy={150 - 138 * Math.cos(angle)} r="8" className="arc-knob" />
      </g>
    </svg>
  );
}

function Disc({ light, mode, disabled, onChange }: Props) {
  const { hue, saturation, mirek } = light;
  const [cold, warm] = light.mirekRange;
  const angle = ((hue - TURN) * Math.PI) / 180;
  const knob =
    mode === "color"
      ? { x: 50 + saturation * 0.46 * Math.sin(angle), y: 50 - saturation * 0.46 * Math.cos(angle) }
      : { x: 50, y: 8 + 84 * ((warm - mirek) / (warm - cold)) };
  const kelvin = Math.round(1e6 / mirek / 50) * 50;

  function pick(event: PointerEvent<HTMLDivElement>) {
    if (disabled || !(event.buttons & 1)) return;
    const { x, y, angle } = position(event, event.currentTarget);
    if (mode === "white") {
      const share = clamp((y * 50 + 42) / 84, 0, 1);
      return onChange({ mode, mirek: Math.round(warm - share * (warm - cold)) });
    }
    onChange({
      mode,
      hue: Math.round(angle + TURN + 360) % 360,
      saturation: Math.round(clamp(Math.hypot(x, y) / 0.92, 0, 1) * 100),
    });
  }

  function step(event: KeyboardEvent) {
    const across = { ArrowLeft: -1, ArrowRight: 1 }[event.key] ?? 0;
    const up = { ArrowDown: -1, ArrowUp: 1 }[event.key] ?? 0;
    if (disabled || (!across && !up)) return;
    event.preventDefault();
    if (mode === "white") onChange({ mode, mirek: clamp(mirek + (across + up) * 10, cold, warm) });
    else onChange({ mode, hue: (hue + across * 5 + 360) % 360, saturation: clamp(saturation + up * 5, 0, 100) });
  }

  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={mode === "color" ? "Color" : "White temperature"}
      aria-disabled={disabled}
      aria-valuemin={mode === "color" ? 0 : cold}
      aria-valuemax={mode === "color" ? 359 : warm}
      aria-valuenow={mode === "color" ? hue : mirek}
      aria-valuetext={mode === "color" ? `Hue ${hue} degrees, saturation ${saturation}%` : `${kelvin} kelvin`}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        pick(event);
      }}
      onPointerMove={pick}
      onKeyDown={step}
      className="disc"
    >
      {/* Both faces stay mounted so switching fades between them. */}
      <span className="face face-color" data-shown={mode === "color"} />
      <span className="face face-white" data-shown={mode === "white"} />
      <span
        className="knob"
        style={css({ left: `${knob.x}%`, top: `${knob.y}%`, "--tint": swatch({ ...light, mode }) })}
      />
    </div>
  );
}
