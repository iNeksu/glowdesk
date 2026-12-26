import { invoke } from "@tauri-apps/api/core";
import {
  Activity,
  ArrowLeft,
  Blend,
  BookmarkPlus,
  CircleArrowUp,
  CircleX,
  Clock,
  Download,
  Ear,
  Gauge,
  Hand,
  Hash,
  LayoutGrid,
  Lightbulb,
  LightbulbOff,
  Mic,
  Palette,
  PanelBottom,
  Pipette,
  Play,
  Power,
  RefreshCw,
  Rocket,
  RotateCcw,
  Scaling,
  SlidersHorizontal,
  SunMoon,
  Timer,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { act } from "./actions.ts";
import { checkUpdate, heard, newest, resetSettings } from "./background.ts";
import { useOwn } from "./custom.ts";
import { GALLERY } from "./gallery.ts";
import { check, setLeds, useLights } from "./lights.ts";
import { namedScenes } from "./actions.ts";
import { useScenes } from "./scenes.ts";
import {
  ACTIONS,
  changeSettings,
  CLAP_SETS,
  COLORS,
  DEFAULTS,
  LEVELS,
  useSettings,
  type Action,
  type ClapSet,
  type ClapStep,
  type Settings as Values,
} from "./settings.ts";
import { css, isOn, KIND_ICONS, Slider, toast, Toggle } from "./ui.tsx";

const THEMES = { system: "Same as Windows", dark: "Dark", black: "Black", light: "Light" };
const ACCENTS = ["#ff9d4d", "#ff6f61", "#ff6fae", "#b18cff", "#6f9bff", "#4cc9f0", "#4fd6a0"];
const SIZES = [85, 100, 115, 130];
/** Matches USUAL_LEDS and MOST_LEDS in board.rs, USUAL_ZONES and ZONES in pc.rs. */
const COUNTED = {
  leds: {
    ...{ label: "LEDs", usual: 60, most: 120 },
    help: "LEDs on each ARGB connector. Turn on the Comet effect and lower this until the comet comes back without a pause. If some LEDs stay dark, raise it.",
  },
  zones: {
    ...{ label: "Zones", usual: 3, most: 12 },
    help: "Parts of your SteelSeries gear that light up separately. Most mice have 3. Effects run from the first to the last.",
  },
};

type RowProps = { icon: LucideIcon; label: string; help?: ReactNode; children: ReactNode };
const Row = ({ icon: Icon, label, help, children }: RowProps) => (
  <div className="setting">
    <Icon aria-hidden="true" />
    <span>
      {label}
      {help && <small>{help}</small>}
    </span>
    {children}
  </div>
);

export default function Settings({ onClose }: { onClose: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  const settings = useSettings();
  const [about, setAbout] = useState({ version: "", updates: false, autostart: false });
  const [tab, setTab] = useState<keyof typeof tabs>("general");
  useEffect(() => {
    back.current!.focus();
    invoke<typeof about>("about").then(setAbout);
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  type Switches = { [K in keyof Values]: Values[K] extends boolean ? K : never }[keyof Values];
  const toggle = (icon: LucideIcon, key: Switches, label: string, help?: string) => (
    <Row icon={icon} label={label} help={help}>
      <Toggle label={label} on={settings[key]} onChange={(on) => changeSettings({ [key]: on })} />
    </Row>
  );
  const tabs = {
    general: {
      title: "General",
      icon: SlidersHorizontal,
      body: (
        <>
          <Row icon={Power} label="Start with Windows">
            <Toggle
              label="Start with Windows"
              on={about.autostart}
              onChange={(on) => invoke("start_with_windows", { on }).then(() => setAbout({ ...about, autostart: on }))}
            />
          </Row>
          {toggle(PanelBottom, "startHidden", "Start next to the clock", "Glowdesk starts without opening its window.")}
          <Row icon={Rocket} label="When Glowdesk starts" help="Runs after 6 seconds, once the bulbs have connected.">
            <ActionPicker label="When Glowdesk starts" value={settings.onStart} onChange={(onStart) => changeSettings({ onStart })} />
          </Row>
          {toggle(CircleX, "closeQuits", "Quit with the close button", "Off, the window hides next to the clock and the lights stay connected.")}
          {toggle(LightbulbOff, "offOnQuit", "Turn the lights off when I quit")}
        </>
      ),
    },
    look: {
      title: "Appearance",
      icon: Palette,
      body: (
        <>
          <Row icon={SunMoon} label="Theme">
            <Pick label="Theme" options={THEMES} value={settings.theme} onChange={(theme) => changeSettings({ theme })} />
          </Row>
          <Row icon={Pipette} label="Accent color" help={settings.accent === "light" ? "Follows the light you have open." : undefined}>
            <div role="group" aria-label="Accent color" className="accents">
              <button type="button" className="pill plain" aria-pressed={settings.accent === "light"} onClick={() => changeSettings({ accent: "light" })}>
                From the light
              </button>
              {ACCENTS.map((accent) => (
                <button
                  key={accent}
                  type="button"
                  aria-label={`Accent ${accent}`}
                  aria-pressed={settings.accent === accent}
                  className="preset"
                  style={css({ "--tint": accent })}
                  onClick={() => changeSettings({ accent })}
                />
              ))}
            </div>
          </Row>
          <Row icon={Blend} label="Background glow">
            <Level label="Background glow" value={settings.glow} onChange={(glow) => changeSettings({ glow })} />
          </Row>
          <Row icon={Scaling} label="Size">
            <Pick
              label="Size"
              options={Object.fromEntries(SIZES.map((size) => [size, `${size}%`]))}
              value={String(settings.size)}
              onChange={(size) => changeSettings({ size: Number(size) })}
            />
          </Row>
          <Row icon={Activity} label="Animations" help="Less keeps the window still. Your lights move either way.">
            <Pick label="Animations" options={{ full: "Full", less: "Less" }} value={settings.motion} onChange={(motion) => changeSettings({ motion })} />
          </Row>
          {toggle(LayoutGrid, "showScenes", "Show scenes", "You can still reach them from the icon next to the clock.")}
        </>
      ),
    },
    claps: { title: "Claps", icon: Hand, body: <Claps settings={settings} /> },
    lights: { title: "Lights", icon: Lightbulb, body: <Lights /> },
    about: {
      title: "Updates",
      icon: CircleArrowUp,
      body: (
        <>
          <Updates {...about} toggle={toggle(Clock, "updates", "Look for updates once a day")} />
          <Row icon={RotateCcw} label="Reset settings" help="Your lights, scenes, effects and clap sets stay.">
            <button type="button" className="ghost framed" onClick={() => resetSettings(DEFAULTS)}>
              Reset
            </button>
          </Row>
          <p className="hint">Glowdesk is free software under the GPL, version 3 or later.</p>
        </>
      ),
    },
  };

  return (
    <main aria-labelledby="settings-title" className="settings">
      <nav aria-label="Settings sections" className="sidebar">
        <header className="settings-head">
          <button ref={back} type="button" aria-label="Back to the lights" title="Back to the lights" onClick={onClose} className="icon-button">
            <ArrowLeft />
          </button>
          <h1 id="settings-title">Settings</h1>
        </header>
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => {
          const { title, icon: Icon } = tabs[key];
          return (
            <button key={key} type="button" aria-current={tab === key} onClick={() => setTab(key)}>
              <Icon aria-hidden="true" />
              {title}
            </button>
          );
        })}
      </nav>
      <div key={tab} className="settings-page">
        <section aria-labelledby="settings-tab" data-wide={tab === "claps"}>
          <h2 id="settings-tab" className="title">
            {tabs[tab].title}
          </h2>
          {tabs[tab].body}
        </section>
      </div>
    </main>
  );
}

type PickProps<T extends string> = { label: string; options: Record<T, string>; value: T; onChange: (value: T) => void };
const Pick = <T extends string>({ label, options, value, onChange }: PickProps<T>) => (
  <div role="group" aria-label={label} className="pills">
    {(Object.keys(options) as T[]).map((key) => (
      <button key={key} type="button" className="pill plain" aria-pressed={value === key} onClick={() => onChange(key)}>
        {options[key]}
      </button>
    ))}
  </div>
);

const Level = ({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) => (
  <input
    type="range"
    className="level"
    aria-label={label}
    aria-valuetext={`${value}%`}
    min={0}
    max={100}
    value={value}
    style={css({ "--fill": `${value}%` })}
    onChange={(event) => onChange(event.target.valueAsNumber)}
  />
);

const Options = ({ kind, items }: { kind: string; items: { id: string; name: string }[] }) =>
  items.map(({ id, name }) => (
    <option key={id} value={`${kind}:${id}`}>
      {name}
    </option>
  ));

function ActionPicker({ label, value, onChange }: { label: string; value: Action; onChange: (value: Action) => void }) {
  useScenes();
  const scenes = namedScenes();
  // Lists only suit the strip they were made for.
  const effects = [...useOwn(), ...GALLERY].filter(({ kind }) => kind !== "list");
  const [kind, id] = value.split(":");
  const gone = (kind === "scene" && !scenes.some((scene) => scene.id === id)) || (kind === "effect" && !effects.some((effect) => effect.id === id));
  return (
    <select aria-label={label} className="field" value={value} onChange={(event) => onChange(event.target.value as Action)}>
      {gone && <option value={value}>Deleted {kind}</option>}
      {Object.entries(ACTIONS).map(([key, text]) => (
        <option key={key} value={key}>
          {text}
        </option>
      ))}
      <optgroup label="Brightness">
        <Options kind="level" items={LEVELS.map((level) => ({ id: String(level), name: `${level}%` }))} />
      </optgroup>
      <optgroup label="Colors">
        <Options kind="color" items={Object.keys(COLORS).map((name) => ({ id: name, name }))} />
      </optgroup>
      <optgroup label="Scenes">
        <Options kind="scene" items={scenes} />
      </optgroup>
      <optgroup label="Effects">
        <Options kind="effect" items={effects} />
      </optgroup>
    </select>
  );
}

const COUNTS = ["One clap", "Two claps", "Three claps", "Four claps"];
const GAPS = { 350: "Short", 550: "Normal", 800: "Long" };

function Claps({ settings }: { settings: Values }) {
  const lights = useLights();
  const [naming, setNaming] = useState(false);
  const { claps, sensitivity, clapGap, clapSteps, clapSets, clapHours } = settings;
  const same = (steps: ClapStep[]) => steps.every(({ action, lights }, index) => action === clapSteps[index].action && lights === clapSteps[index].lights);
  const known = [...clapSets, ...CLAP_SETS].some(({ steps }) => same(steps));
  const setStep = (index: number, step: Partial<ClapStep>) =>
    changeSettings({ clapSteps: clapSteps.map((old, at) => (at === index ? { ...old, ...step } : old)) });
  const setHours = (hours: Partial<Values["clapHours"]>) => changeSettings({ clapHours: { ...clapHours, ...hours } });

  function pick({ name, steps }: ClapSet) {
    if (same(steps)) return;
    changeSettings({ clapSteps: steps });
    // Choices that no set holds would be lost without a way back.
    if (!known) toast(`Claps now use ${name}`, () => changeSettings({ clapSteps }));
  }
  function remove(set: ClapSet) {
    changeSettings({ clapSets: clapSets.filter(({ id }) => id !== set.id) });
    toast(`Deleted ${set.name}`, () => changeSettings({ clapSets }));
  }

  return (
    <div className="claps">
      <div>
        <h3>Ready sets</h3>
        <ul className="clap-sets">
          {[...clapSets, ...CLAP_SETS].map((set) => (
            <li key={set.id}>
              <button type="button" className="pill plain" aria-pressed={same(set.steps)} onClick={() => pick(set)}>
                {set.name}
              </button>
              {clapSets.includes(set) && (
                <button type="button" aria-label={`Delete ${set.name}`} title="Delete" onClick={() => remove(set)} className="icon-button">
                  <Trash2 />
                </button>
              )}
            </li>
          ))}
          {!known && !naming && (
            <li>
              <button type="button" className="pill" onClick={() => setNaming(true)}>
                <BookmarkPlus aria-hidden="true" />
                Save mine
              </button>
            </li>
          )}
        </ul>
        {naming && (
          <form
            className="clap-name"
            onSubmit={(event) => {
              event.preventDefault();
              const name = String(new FormData(event.currentTarget).get("name")).trim();
              if (!name) return;
              changeSettings({ clapSets: [...clapSets, { id: crypto.randomUUID(), name, steps: clapSteps }] });
              setNaming(false);
            }}
          >
            <input
              name="name"
              autoFocus
              maxLength={24}
              className="field"
              aria-label="Name of the set"
              placeholder="Name of the set"
              onKeyDown={(event) => {
                if (event.key !== "Escape") return;
                // Otherwise it would close the settings too.
                event.nativeEvent.stopImmediatePropagation();
                event.stopPropagation();
                setNaming(false);
              }}
            />
            <button type="submit" className="primary">
              Save
            </button>
          </form>
        )}

        <h3>What claps do</h3>
        <ol className="clap-steps">
          {clapSteps.map(({ action, lights: target }, index) => (
            <li key={index} data-off={action === "none"}>
              <span>
                <i aria-hidden="true">
                  {Array.from({ length: index + 1 }, (_, dot) => (
                    <b key={dot} />
                  ))}
                </i>
                {COUNTS[index]}
              </span>
              <ActionPicker label={COUNTS[index]} value={action} onChange={(action) => setStep(index, { action })} />
              <select
                aria-label={`Lights for ${COUNTS[index].toLowerCase()}`}
                className="field"
                value={target}
                disabled={action === "none"}
                onChange={(event) => setStep(index, { lights: event.target.value })}
              >
                <option value="all">All lights</option>
                {target !== "all" && !lights.some(({ id }) => id === target) && <option value={target}>Removed light</option>}
                {lights.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={`Try ${COUNTS[index].toLowerCase()}`}
                title="Try it"
                disabled={action === "none"}
                onClick={() => act(action, target)}
                className="icon-button"
              >
                <Play />
              </button>
            </li>
          ))}
        </ol>
        <p className="hint">A door or a dropped cup can sound like one clap, so one clap is best left at nothing.</p>
      </div>

      <div>
        <h3>Microphone</h3>
        <Row icon={Ear} label="Listen for claps" help="Glowdesk never records or sends the sound.">
          <Toggle label="Listen for claps" on={claps} onChange={(claps) => changeSettings({ claps })} />
        </Row>
        {claps && <Listening needed={100 - sensitivity} />}
        <Row icon={Mic} label="Microphone" help="If clapping does not move the bar, pick another one.">
          <Microphones />
        </Row>
        <Row icon={Gauge} label="Sensitivity" help="Turn it up if claps are missed.">
          <Level label="Sensitivity" value={sensitivity} onChange={(sensitivity) => changeSettings({ sensitivity })} />
        </Row>
        <Row icon={Timer} label="Pause between claps" help="With a short one the lights react sooner, but you have to clap faster.">
          <Pick label="Pause between claps" options={GAPS} value={String(clapGap) as never} onChange={(gap) => changeSettings({ clapGap: Number(gap) })} />
        </Row>
        <Row icon={Clock} label="Only at certain hours" help="The microphone is off the rest of the time.">
          <Toggle label="Only at certain hours" on={clapHours.on} onChange={(on) => setHours({ on })} />
        </Row>
        {clapHours.on && (
          <div className="hours">
            <label>
              From
              <input type="time" required className="field" value={clapHours.from} onChange={({ target }) => target.value && setHours({ from: target.value })} />
            </label>
            <label>
              to
              <input type="time" required className="field" value={clapHours.to} onChange={({ target }) => target.value && setHours({ to: target.value })} />
            </label>
          </div>
        )}
      </div>
    </div>
  );
}

type Microphone = { id: string; name: string };
function Microphones() {
  const { microphone } = useSettings();
  const [found, setFound] = useState<Microphone[]>([]);
  useEffect(() => void invoke<Microphone[]>("microphones").then(setFound, () => {}), []);
  return (
    <select aria-label="Microphone" className="field" value={microphone} onChange={({ target }) => changeSettings({ microphone: target.value })}>
      <option value="">Same as Windows</option>
      {microphone && !found.some(({ id }) => id === microphone) && <option value={microphone}>Not plugged in</option>}
      {found.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}

function Listening({ needed }: { needed: number }) {
  const { level, claps, at, deaf, resting } = heard.use();
  return (
    <div className="listening" data-deaf={deaf}>
      <div className="meter" style={css({ "--level": `${level}%`, "--needed": `${needed}%` })} data-loud={level > needed}>
        <i />
      </div>
      <p role="status" key={at}>
        {deaf
          ? "The microphone does not answer. Check that one is connected and that Windows lets desktop apps use it, under Privacy and security, Microphone."
          : resting
            ? "Not listening now, because of the hours below."
            : claps
              ? `Heard ${COUNTS[claps - 1].toLowerCase()}`
              : "Clap to try it. The bar has to pass the line. Knocks and typing move the bar but do not count."}
      </p>
    </div>
  );
}

function Lights() {
  const lights = useLights();
  if (!lights.length) return <p className="hint">Add a light first. The plus button in the main window does it.</p>;
  return lights.map((light) => {
    const { id, name, abilities, checking, counts, leds } = light;
    const counted = counts ? COUNTED[counts] : undefined;
    const rate = abilities && Math.round(1000 / abilities.interval);
    return (
      <div key={id} className="setting-group">
        <Row
          icon={KIND_ICONS[light.kind]}
          label={name}
          help={checking ? "Checking how fast it can change." : rate ? `Takes ${rate} changes a second.` : "Not checked yet. Turn it on first."}
        >
          <button type="button" className="ghost framed" disabled={!isOn(light) || checking} onClick={() => check(id, true)}>
            <RefreshCw aria-hidden="true" />
            Check again
          </button>
        </Row>
        {counted && (
          <>
            <Slider
              label={counted.label}
              icon={<Hash aria-hidden="true" />}
              min={1}
              max={counted.most}
              value={leds ?? counted.usual}
              text={String(leds ?? counted.usual)}
              disabled={light.status !== "ready"}
              onChange={(count) => setLeds(id, count)}
            />
            <p className="hint">{counted.help}</p>
          </>
        )}
      </div>
    );
  });
}

function Updates({ version, updates, toggle }: { version: string; updates: boolean; toggle: ReactNode }) {
  const release = newest.use();
  const [busy, setBusy] = useState(false);
  const look = () => {
    setBusy(true);
    checkUpdate()
      .then((found) => found || toast("You have the newest version"))
      .catch((error) => toast(String(error)))
      .finally(() => setBusy(false));
  };
  return (
    <>
      <Row
        icon={Download}
        label={`Glowdesk ${version}`}
        help={updates ? undefined : "This copy was built by hand, so it cannot update itself. Copies from the GitHub releases do."}
      >
        <button type="button" className="ghost framed" disabled={!updates || busy} onClick={look}>
          {busy ? "Looking" : "Look for updates"}
        </button>
      </Row>
      {release && (
        <div className="release">
          <strong>Version {release.version} is out</strong>
          {release.notes && <pre>{release.notes}</pre>}
          <InstallButton />
        </div>
      )}
      {updates && toggle}
    </>
  );
}

export function InstallButton() {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="primary"
      disabled={busy}
      onClick={() => {
        setBusy(true);
        invoke("install_update").catch((error) => {
          setBusy(false);
          toast(String(error));
        });
      }}
    >
      {busy ? "Downloading" : "Update and restart"}
    </button>
  );
}
