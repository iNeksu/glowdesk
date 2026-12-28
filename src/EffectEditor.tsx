import {
  ArrowLeft,
  ArrowRight,
  Blend,
  CircleHelp,
  CodeXml,
  CopyPlus,
  Dices,
  Droplet,
  Flame,
  Gauge,
  HeartPulse,
  Link2,
  ListVideo,
  LoaderPinwheel,
  Palette,
  Pause,
  Plus,
  Redo2,
  Repeat,
  Shuffle,
  Sparkles,
  Sun,
  Sunrise,
  Timer,
  Trash2,
  Undo2,
  Users,
  Waves,
  Wind,
  X,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Help from "./Help.tsx";
import Preview from "./Preview.tsx";
import { CodeError, compileCode } from "./code.ts";
import { fromRgb, toRgbBytes } from "./color.ts";
import { DRAFT, getOwn, MAX_CODE, MAX_ITEMS, MAX_NAME, MAX_STOPS, sameName, setDraft, storeOwn, useOwn } from "./custom.ts";
import { effectGroups } from "./effects.ts";
import {
  EASES,
  MOTIONS,
  newMotion,
  ORDERS,
  PATHS,
  type CodeEffect,
  type CustomEffect,
  type Ease,
  type ListEffect,
  type MotionType,
  type Stop,
  type VisualEffect,
} from "./engine.ts";
import { all, change, useLights, type Light, type Look } from "./lights.ts";
import { DIRECTIONS, MIX_COLORS, mixOf, SMOOTH_SPEED, STYLE_NAMES, type Direction, type MixColor, type Style } from "./mix.ts";
import { PALETTES } from "./palettes.ts";
import { REFERENCE } from "./reference.ts";
import { capture } from "./scenes.ts";
import { linkTo } from "./share.ts";
import { css, Replace, Slider, swatch, toast } from "./ui.tsx";

const tint = ({ hue, saturation }: Pick<Stop, "hue" | "saturation">) => swatch({ mode: "color", hue, saturation });
const dimmed = (stop: Stop) => `color-mix(in srgb, ${tint(stop)} ${25 + stop.brightness * 0.75}%, #14161b)`;
const hex = (stop: Stop) => `#${toRgbBytes(stop).map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const between = (min: number, max: number) => Math.round(min + Math.random() * (max - min));

const KINDS = {
  visual: { label: "Visual", icon: Palette },
  code: { label: "Code", icon: CodeXml },
  list: { label: "Sequence", icon: ListVideo },
};
type Kind = keyof typeof KINDS;

const MOTION_ICONS: Record<MotionType, LucideIcon> = {
  ...{ breathe: Wind, heartbeat: HeartPulse, flicker: Flame, drift: Shuffle, spin: LoaderPinwheel },
  ...{ wash: Waves, flash: Zap, sparkle: Sparkles, arrive: Sunrise },
};

type Props = {
  /** The effect to start from. It is saved under its own id if the user made it, or as a new one. */
  effect: CustomEffect;
  light: Light;
  /** Whether a light is on to show the changes while editing. */
  live: boolean;
  onPreview: (look: Look) => void;
  onClose: () => void;
};

/** Lights that play it go back to their color. */
export function removeEffect({ id, name }: CustomEffect) {
  const own = getOwn();
  storeOwn(own.filter((effect) => effect.id !== id));
  const playing = ({ on, mode, custom }: Light) => on && mode === "effect" && (custom === id || custom === DRAFT);
  for (const light of all().filter(playing)) change(light.id, { mode: "color", custom: "" });
  toast(`Deleted ${name}`, () => storeOwn(own));
}

export const copyEffect = (effect: CustomEffect) =>
  linkTo(effect)
    .then((link) => navigator.clipboard.writeText(link))
    .then(() => toast("Copied a link. Send it to anyone who has Glowdesk"))
    .catch(() => toast("Windows did not allow access to the clipboard"));

export default function EffectEditor({ effect, light, live, onPreview, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const own = useOwn();
  const lights = useLights();
  const isOwn = own.some(({ id }) => id === effect.id);
  const groups = effectGroups(light);
  const [previewing] = useState(live);
  const [before] = useState(() => capture(lights.filter(({ status }) => status === "ready")));
  const [helping, setHelping] = useState(false);
  /** Another effect that already has the name. */
  const [taken, setTaken] = useState<CustomEffect | undefined>();

  /** One draft for each way of making an effect, so switching between them loses nothing. */
  const [drafts, setDrafts] = useState<{ [K in Kind]: Extract<CustomEffect, { kind: K }> }>(() => {
    const { id, name, spread } = effect;
    const first = groups[0]?.effects ?? [];
    return {
      visual: {
        ...{ id, name, spread, kind: "visual", order: "forward", path: "direct", repeat: 0, soften: 0, motions: [] },
        stops: [260, 330].map((hue) => ({ hue, saturation: 90, brightness: 90, seconds: 4, hold: 0, ease: "smooth" })),
      },
      code: { id, name, spread, kind: "code", code: "# Change a number and watch the preview\nhue = 200 + 60 * noise(t / 4)\nbright = 30 + 60 * wave(6)" },
      list: { id, name, spread, kind: "list", modes: light.modes, items: first.slice(0, 2).map(({ id }) => ({ effect: id, seconds: 15, speed: SMOOTH_SPEED })) },
      [effect.kind]: effect,
    };
  });
  const [kind, setKind] = useState<Kind>(effect.kind);
  const [name, setName] = useState(effect.name);
  const [past, setPast] = useState<CustomEffect[]>([]);
  const [future, setFuture] = useState<CustomEffect[]>([]);
  const lastEdit = useRef({ key: "", at: 0 });
  const draft: CustomEffect = drafts[kind];

  let problem: CodeError | undefined;
  if (draft.kind === "code")
    try {
      compileCode(draft.code);
    } catch (error) {
      problem = error as CodeError;
    }
  // While the code has a mistake, the preview and the light stay on the last version that worked.
  const working = useRef(draft);
  if (!problem) working.current = draft;

  useEffect(() => {
    dialog.current!.showModal();
    dialog.current!.querySelector<HTMLElement>(".field")!.focus();
  }, []);
  useEffect(() => {
    if (problem) return;
    // Typing and dragging would otherwise restart the effect on every step.
    const timer = setTimeout(() => {
      setDraft(draft);
      if (previewing) onPreview({ mode: "effect", custom: DRAFT });
    }, 120);
    return () => clearTimeout(timer);
  }, [draft]);

  const put = (next: CustomEffect) => {
    setKind(next.kind);
    setDrafts((drafts) => ({ ...drafts, [next.kind]: next }));
  };
  /** Quick changes to the same thing count as one step to undo. */
  function edit(next: CustomEffect, key = "") {
    const now = Date.now();
    if (!key || key !== lastEdit.current.key || now - lastEdit.current.at > 900) setPast([...past.slice(-99), draft]);
    lastEdit.current = { key, at: now };
    setFuture([]);
    put(next);
  }
  function undo() {
    if (!past.length) return;
    setFuture([draft, ...future]);
    put(past.at(-1)!);
    setPast(past.slice(0, -1));
    lastEdit.current.key = "";
  }
  function redo() {
    if (!future.length) return;
    setPast([...past, draft]);
    put(future[0]);
    setFuture(future.slice(1));
    lastEdit.current.key = "";
  }

  const affected = (id: string) =>
    lights.filter(({ mode, custom }) => mode === "effect" && (custom === id || custom === DRAFT));

  function cancel() {
    for (const { id } of affected(DRAFT)) if (before[id]) change(id, { custom: "", ...before[id] });
    onClose();
  }

  function save(replace?: CustomEffect) {
    if (problem) return toast(`Line ${problem.line}: ${problem.message}`);
    const same = sameName(name, isOwn ? effect.id : undefined);
    if (same && !replace) return setTaken(same);
    // The replaced one lends its id, so scenes and claps that use it play the new one.
    const saved = { ...draft, name: name.trim(), id: replace?.id ?? (isOwn ? effect.id : crypto.randomUUID()) };
    const playing = [...affected(saved.id), ...(isOwn ? affected(effect.id) : [])];
    const others = own.filter(({ id }) => id !== effect.id || id === saved.id);
    storeOwn(others.some(({ id }) => id === saved.id) ? others.map((old) => (old.id === saved.id ? saved : old)) : [saved, ...others]);
    for (const { id, on } of playing) if (on) change(id, { mode: "effect", custom: saved.id });
    toast(`${replace ? "Replaced" : "Saved"} ${saved.name}`, replace && (() => storeOwn(own)));
    onClose();
  }

  function remove() {
    removeEffect(effect);
    onClose();
  }

  const copy = () => copyEffect({ ...draft, name: name.trim() || "Untitled" });

  const kinds = (Object.keys(KINDS) as Kind[]).filter((kind) => kind !== "list" || drafts.list.items.length);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="editor-title"
      className="sheet editor"
      onCancel={(event) => {
        // A help window or a file picker inside also sends this.
        if (event.target !== dialog.current) return;
        event.preventDefault();
        cancel();
      }}
      onKeyDown={(event) => {
        if (!event.ctrlKey || event.target instanceof HTMLTextAreaElement || (event.target as HTMLElement).matches(".field")) return;
        const key = event.key.toLowerCase();
        if (key === "z" && !event.shiftKey) undo();
        else if (key === "y" || key === "z") redo();
        else return;
        event.preventDefault();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <header className="editor-row">
          <h2 id="editor-title" className="sr-only">
            {isOwn ? "Edit effect" : "New effect"}
          </h2>
          <input
            className="field flex-1"
            value={name}
            required
            pattern=".*\S.*"
            maxLength={MAX_NAME}
            placeholder="Name your effect"
            aria-label="Effect name"
            onChange={(event) => setName(event.target.value)}
          />
          <IconButton label="Undo" disabled={!past.length} onClick={undo} icon={<Undo2 />} />
          <IconButton label="Redo" disabled={!future.length} onClick={redo} icon={<Redo2 />} />
          <IconButton label="Copy a link to share" onClick={copy} icon={<Link2 />} />
          <IconButton label="Help" onClick={() => setHelping(true)} icon={<CircleHelp />} />
          <IconButton label="Close without saving" onClick={cancel} icon={<X />} />
        </header>

        <div role="group" aria-label="How to make it" className="tabs" style={css({ "--at": kinds.indexOf(kind), "--of": kinds.length })}>
          {kinds.map((key) => {
            const { label, icon: Icon } = KINDS[key];
            return (
              <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)}>
                <Icon aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>

        {working.current.kind === kind && kind !== "list" && <Preview effect={working.current} speed={light.speed} points={light.points} />}

        {draft.kind === "visual" && <Visual draft={draft} edit={edit} />}
        {draft.kind === "code" && <Code draft={draft} problem={problem} edit={edit} />}
        {draft.kind === "list" && <Sequence draft={draft} light={light} edit={edit} />}

        {taken && (
          <Replace name={taken.name} onCancel={() => setTaken(undefined)} onReplace={() => save(taken)}>
            You already have an effect with this name. Replacing it also changes it in your scenes.
          </Replace>
        )}
        <footer className="editor-row editor-foot">
          {isOwn && (
            <button type="button" className="link danger" onClick={remove}>
              Delete
            </button>
          )}
          <p className="hint flex-1">
            {previewing ? "Your light shows the changes as you make them." : "Turn the light on first to see your changes live."}
          </p>
          <button type="button" className="ghost" onClick={cancel}>
            Cancel
          </button>
          <button className="primary">Save effect</button>
        </footer>
      </form>
      {helping && <Help topic={kind === "list" ? "leds" : kind} onClose={() => setHelping(false)} />}
    </dialog>
  );
}

type Edit = (next: CustomEffect, key?: string) => void;
type IconButtonProps = { label: string; icon: ReactNode; disabled?: boolean; onClick: () => void };

const IconButton = ({ label, icon, disabled, onClick }: IconButtonProps) => (
  <button type="button" className="icon-button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    {icon}
  </button>
);

type PillsProps<T extends string> = { label: string; options: Record<T, string>; value: T; onChange: (value: T) => void };

const Pills = <T extends string>({ label, options, value, onChange }: PillsProps<T>) => (
  <div role="group" aria-label={label} className="pills">
    <span>{label}</span>
    {(Object.keys(options) as T[]).map((key) => (
      <button key={key} type="button" className="pill plain" aria-pressed={value === key} onClick={() => onChange(key)}>
        {options[key]}
      </button>
    ))}
  </div>
);

const easeLabels = Object.fromEntries(Object.entries(EASES).map(([key, { label }]) => [key, label])) as Record<Ease, string>;

function Visual({ draft, edit }: { draft: VisualEffect; edit: Edit }) {
  const [picked, setPicked] = useState(0);
  const { stops, motions } = draft;
  // Undo can bring back a shorter list.
  const selected = Math.min(picked, stops.length - 1);
  const stop = stops[selected];

  const setStops = (stops: Stop[], key?: string) => edit({ ...draft, stops }, key);
  const editStop = (changes: Partial<Stop>) =>
    setStops(stops.map((old, index) => (index === selected ? { ...old, ...changes } : old)), `${selected}${Object.keys(changes)}`);
  const recolor = (colors: [number, number][]) =>
    setStops(
      Array.from({ length: Math.max(stops.length, colors.length) }, (_, index): Stop => {
        const [hue, saturation] = colors[index % colors.length];
        return { ...(stops[index] ?? stop), hue, saturation };
      }),
    );
  function move(by: number) {
    const next = [...stops];
    [next[selected], next[selected + by]] = [next[selected + by], next[selected]];
    setPicked(selected + by);
    setStops(next);
  }

  return (
    <div className="editor-columns">
      <fieldset>
        <legend>Colors</legend>
        <div className="timeline" role="group" aria-label="Colors in the effect">
          {stops.map((stop, index) => (
            <button
              key={index}
              type="button"
              aria-pressed={index === selected}
              aria-label={`Color ${index + 1}, ${stop.seconds} seconds`}
              onClick={() => setPicked(index)}
              style={css({
                flexGrow: Math.sqrt(stop.seconds),
                "--tint": dimmed(stop),
                "--next": dimmed(stop.ease === "jump" ? stop : stops[(index + 1) % stops.length]),
              })}
            >
              <i />
            </button>
          ))}
        </div>
        <div className="editor-row">
          <span className="flex-1">
            Color {selected + 1} of {stops.length}
          </span>
          <IconButton label="Move earlier" disabled={!selected} onClick={() => move(-1)} icon={<ArrowLeft />} />
          <IconButton label="Move later" disabled={selected === stops.length - 1} onClick={() => move(1)} icon={<ArrowRight />} />
          <IconButton
            label="Add a copy of this color"
            disabled={stops.length >= MAX_STOPS}
            onClick={() => {
              setPicked(selected + 1);
              setStops(stops.toSpliced(selected + 1, 0, stop));
            }}
            icon={<CopyPlus />}
          />
          <IconButton
            label="Remove this color"
            disabled={stops.length === 1}
            onClick={() => setStops(stops.toSpliced(selected, 1))}
            icon={<Trash2 />}
          />
          <input
            type="color"
            className="picker"
            aria-label="Pick an exact color"
            title="Pick an exact color"
            value={hex(stop)}
            onChange={(event) => {
              const channels = event.target.value.match(/\w\w/g)!.map((v) => parseInt(v, 16) / 255);
              const { hue, saturation } = fromRgb(channels);
              editStop({ hue: Math.round(hue) % 360, saturation: Math.round(saturation) });
            }}
          />
        </div>
        <div className="sliders">
          <Slider
            label="Color"
            icon={<Palette aria-hidden="true" />}
            value={stop.hue}
            min={0}
            max={359}
            text={`${stop.hue}°`}
            track="linear-gradient(to right in hsl longer hue, red, red)"
            onChange={(hue) => editStop({ hue })}
          />
          <Slider
            label="Strength"
            icon={<Droplet aria-hidden="true" />}
            value={stop.saturation}
            min={0}
            max={100}
            text={`${stop.saturation}%`}
            track={`linear-gradient(to right, #fff, ${tint({ ...stop, saturation: 100 })})`}
            onChange={(saturation) => editStop({ saturation })}
          />
          <Slider
            label="Brightness"
            icon={<Sun aria-hidden="true" />}
            value={stop.brightness}
            min={0}
            max={100}
            text={`${Math.round(stop.brightness)}%`}
            onChange={(brightness) => editStop({ brightness })}
          />
          {/* Squared, so short times are easy to set and long ones still fit. */}
          <Slider
            label="Time"
            icon={<Timer aria-hidden="true" />}
            value={Math.sqrt(stop.seconds)}
            min={Math.sqrt(0.2)}
            max={Math.sqrt(600)}
            step={0.01}
            text={duration(stop.seconds)}
            onChange={(root) => editStop({ seconds: root < 5.5 ? Math.round(root ** 2 * 10) / 10 : Math.round(root ** 2) })}
          />
          <Slider
            label="Hold"
            icon={<Pause aria-hidden="true" />}
            value={stop.hold}
            min={0}
            max={100}
            text={`${stop.hold}%`}
            onChange={(hold) => editStop({ hold })}
          />
        </div>
        <Pills label="Change" options={easeLabels} value={stop.ease} onChange={(ease) => editStop({ ease })} />
        <div className="editor-row wrap">
          <button type="button" className="link" onClick={() => setStops(stops.map((old) => ({ ...old, ease: stop.ease, seconds: stop.seconds, hold: stop.hold })))}>
            Use this timing for all
          </button>
          <button type="button" className="link" onClick={() => setStops(stops.toReversed())}>
            Reverse colors
          </button>
        </div>
        <div className="palettes" role="group" aria-label="Palettes">
          {Object.entries(PALETTES).map(([name, colors]) => (
            <button
              key={name}
              type="button"
              aria-label={`${name} palette`}
              title={name}
              onClick={() => recolor(colors)}
              style={{ background: `linear-gradient(to right, ${colors.map(([hue, saturation]) => tint({ hue, saturation })).join(", ")})` }}
            />
          ))}
          <IconButton
            label="Random colors"
            onClick={() => {
              const start = between(0, 359);
              const step = between(25, 110);
              recolor(Array.from({ length: Math.max(3, stops.length) }, (_, k) => [(start + step * k) % 360, between(60, 100)]));
            }}
            icon={<Dices />}
          />
        </div>
      </fieldset>

      <fieldset>
        <legend>Movement</legend>
        {(Object.keys(MOTIONS) as MotionType[]).map((type) => {
          const { label, help, fields } = MOTIONS[type];
          const Icon = MOTION_ICONS[type];
          const at = motions.findIndex((motion) => motion.type === type);
          const motion = motions[at];
          const set = (next: Partial<typeof motion>, key?: string) =>
            edit({ ...draft, motions: motions.map((old, index) => (index === at ? { ...old, ...next } : old)) }, key);
          return (
            <div key={type} className="motion">
              <label title={help}>
                <input
                  type="checkbox"
                  checked={!!motion?.on}
                  onChange={({ target }) =>
                    motion ? set({ on: target.checked }) : edit({ ...draft, motions: [...motions, newMotion(type)] })
                  }
                />
                <Icon aria-hidden="true" />
                {label}
                <small>{help}</small>
              </label>
              {motion?.on && (
                <div className="sliders">
                  {fields.map(({ key, label, min, max, step, unit }) => (
                    <Slider
                      key={key}
                      {...{ label, min, max, step }}
                      icon={<Gauge aria-hidden="true" />}
                      value={motion.values[key]}
                      text={`${motion.values[key]}${unit === "%" || unit === "°" || unit.startsWith("/") ? unit : ` ${unit}`}`}
                      onChange={(value) => set({ values: { ...motion.values, [key]: value } }, type + key)}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div className="group-title">Playback</div>
        <Pills label="Order" options={ORDERS} value={draft.order} onChange={(order) => edit({ ...draft, order })} />
        <Pills label="Blend" options={PATHS} value={draft.path} onChange={(path) => edit({ ...draft, path })} />
        <div className="sliders">
          <Slider
            label="Soften"
            icon={<Blend aria-hidden="true" />}
            value={draft.soften}
            min={0}
            max={5}
            step={0.1}
            text={`${draft.soften} s`}
            onChange={(soften) => edit({ ...draft, soften }, "soften")}
          />
          <Slider
            label="Rounds"
            icon={<Repeat aria-hidden="true" />}
            value={draft.repeat}
            min={0}
            max={50}
            text={draft.repeat ? `${draft.repeat}` : "Endless"}
            onChange={(repeat) => edit({ ...draft, repeat }, "repeat")}
          />
          <Spread draft={draft} edit={edit} />
        </div>
      </fieldset>
    </div>
  );
}

const duration = (seconds: number) => (seconds < 100 ? `${seconds} s` : `${Math.round(seconds / 6) / 10} min`);

const Spread = ({ draft, edit }: { draft: CustomEffect; edit: Edit }) => (
  <Slider
    label="Offset"
    icon={<Users aria-hidden="true" />}
    value={draft.spread}
    min={0}
    max={100}
    text={`${draft.spread}%`}
    onChange={(spread) => edit({ ...draft, spread }, "spread")}
  />
);

function Code({ draft, problem, edit }: { draft: CodeEffect; problem?: CodeError; edit: Edit }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const numbers = useRef<HTMLDivElement>(null);
  const lines = draft.code.split("\n").length;

  function insert(text: string) {
    area.current!.focus();
    // Goes through the browser, so Ctrl+Z in the text still works.
    document.execCommand("insertText", false, text);
  }

  return (
    <fieldset>
      <legend>Code</legend>
      <div className="code" data-wrong={!!problem}>
        <div ref={numbers} aria-hidden="true">
          {Array.from({ length: lines }, (_, index) => (
            <span key={index} data-wrong={problem?.line === index + 1}>
              {index + 1}
            </span>
          ))}
        </div>
        <textarea
          ref={area}
          aria-label="Code of the effect"
          aria-invalid={!!problem}
          aria-describedby="code-state"
          value={draft.code}
          rows={12}
          maxLength={MAX_CODE}
          spellCheck={false}
          wrap="off"
          onScroll={() => (numbers.current!.scrollTop = area.current!.scrollTop)}
          onChange={(event) => edit({ ...draft, code: event.target.value }, "code")}
        />
      </div>
      <p id="code-state" role="status" className="hint" data-wrong={!!problem}>
        {problem ? `Line ${problem.line}: ${problem.message}.` : "The code works."}
      </p>
      <div className="snippets">
        {REFERENCE.slice(2).map(({ title, entries }) => (
          <div key={title} role="group" aria-label={title}>
            <span>{title}</span>
            {entries.map(([example, meaning]) => (
              <button key={example} type="button" className="pill plain" title={meaning} onClick={() => insert(example)}>
                {example.slice(0, example.indexOf("("))}
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="sliders">
        <Spread draft={draft} edit={edit} />
      </div>
    </fieldset>
  );
}

function Sequence({ draft, light, edit }: { draft: ListEffect; light: Light; edit: Edit }) {
  const groups = effectGroups(light);
  const { items } = draft;
  const setItems = (items: ListEffect["items"], key?: string) => edit({ ...draft, items }, key);
  return (
    <>
      {light.modes === "melk" && <Mix onUse={(effects) => setItems(effects.map((effect) => ({ effect, seconds: 12, speed: SMOOTH_SPEED })))} />}
      <fieldset>
      <legend>Built-in effects, one after another</legend>
      {light.modes === "melk" && <p className="hint">Below 60% speed, most movements on this strip go in visible steps.</p>}
      <ol className="sequence">
        {items.map((item, index) => {
          const set = (changes: Partial<typeof item>) =>
            setItems(items.map((old, at) => (at === index ? { ...old, ...changes } : old)), `${index}${Object.keys(changes)}`);
          return (
            <li key={index}>
              <div className="editor-row">
                <select
                  className="field flex-1"
                  aria-label={`Effect ${index + 1}`}
                  value={item.effect}
                  onChange={(event) => set({ effect: Number(event.target.value) })}
                >
                  {groups.map(({ name, effects }) => (
                    <optgroup key={name} label={name}>
                      {effects.map(({ id, name }) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
                <IconButton
                  label="Move earlier"
                  disabled={!index}
                  onClick={() => setItems(items.toSpliced(index, 1).toSpliced(index - 1, 0, item))}
                  icon={<ArrowLeft className="turned" />}
                />
                <IconButton
                  label="Remove from the sequence"
                  disabled={items.length === 1}
                  onClick={() => setItems(items.toSpliced(index, 1))}
                  icon={<Trash2 />}
                />
              </div>
              <div className="sliders">
                <Slider
                  label="Time"
                  icon={<Timer aria-hidden="true" />}
                  value={Math.sqrt(item.seconds)}
                  min={2}
                  max={Math.sqrt(600)}
                  step={0.01}
                  text={duration(item.seconds)}
                  onChange={(root) => set({ seconds: Math.round(root ** 2) })}
                />
                <Slider
                  label="Speed"
                  icon={<Gauge aria-hidden="true" />}
                  value={item.speed}
                  min={1}
                  max={100}
                  text={`${item.speed}%`}
                  onChange={(speed) => set({ speed })}
                />
              </div>
            </li>
          );
        })}
      </ol>
      <button type="button" className="ghost" disabled={items.length >= MAX_ITEMS} onClick={() => setItems([...items, items.at(-1)!])}>
        <Plus aria-hidden="true" />
        Add an effect
      </button>
      </fieldset>
    </>
  );
}

/** Fills the sequence from a movement and a few colors, because 212 names are hard to choose from. */
function Mix({ onUse }: { onUse: (effects: number[]) => void }) {
  const [style, setStyle] = useState<Style>("Tail");
  const [colors, setColors] = useState<MixColor[]>(["Blue", "Purple"]);
  const [direction, setDirection] = useState<Direction>("both");
  const effects = mixOf(style, colors, direction);
  const styles = Object.fromEntries(STYLE_NAMES.map((name) => [name, name])) as Record<Style, string>;
  return (
    <fieldset className="mix">
      <legend>Mix from colors</legend>
      <Pills label="Movement" options={styles} value={style} onChange={setStyle} />
      <div role="group" aria-label="Colors" className="pills">
        <span>Colors</span>
        {(Object.keys(MIX_COLORS) as MixColor[]).map((color) => (
          <button
            key={color}
            type="button"
            className="pill mix-color"
            aria-pressed={colors.includes(color)}
            disabled={!mixOf(style, [color], direction).length}
            onClick={() => setColors(colors.includes(color) ? colors.filter((other) => other !== color) : [...colors, color])}
          >
            <i style={{ background: color === "White" ? "#fff" : tint({ hue: MIX_COLORS[color], saturation: 100 }) }} />
            {color}
          </button>
        ))}
      </div>
      <Pills label="Direction" options={DIRECTIONS} value={direction} onChange={setDirection} />
      <button type="button" className="primary" disabled={!effects.length} onClick={() => onUse(effects)}>
        Use this mix
      </button>
    </fieldset>
  );
}
