import { AudioLines, Bluetooth, Cpu, Gauge, MonitorPlay, Palette, Search, Sparkles, Sun, ThermometerSun, Trash2, Unplug, WandSparkles } from "lucide-react";
import { useEffect, useState } from "react";
import Dial from "./Dial.tsx";
import Custom from "./Custom.tsx";
import Follow from "./Follow.tsx";
import { Connection } from "./Status.tsx";
import { findCustom } from "./custom.ts";
import { effectGroups, effectName } from "./effects.ts";
import { GALLERY } from "./gallery.ts";
import { remove, rename, retryNow, type Light, type Look } from "./lights.ts";
import { Bars, css, isOn, Slider, swatch, toast, Toggle } from "./ui.tsx";

const TABS = {
  color: { label: "Color", icon: Palette },
  white: { label: "White", icon: ThermometerSun },
  effect: { label: "Effects", icon: Sparkles },
  custom: { label: "Custom", icon: WandSparkles },
  music: { label: "Music", icon: AudioLines },
  screen: { label: "Screen", icon: MonitorPlay },
};
type Tab = keyof typeof TABS;
const tabOf = ({ mode, custom }: Light): Tab => (mode === "effect" && custom ? "custom" : mode);

const COLORS: Look[] = [
  { mode: "color", hue: 0, saturation: 100 },
  { mode: "color", hue: 25, saturation: 95 },
  { mode: "color", hue: 48, saturation: 90 },
  { mode: "color", hue: 130, saturation: 80 },
  { mode: "color", hue: 185, saturation: 80 },
  { mode: "color", hue: 225, saturation: 90 },
  { mode: "color", hue: 275, saturation: 80 },
  { mode: "color", hue: 325, saturation: 75 },
];
const WHITES: Look[] = [447, 370, 300, 250, 200, 156].map((mirek) => ({ mode: "white", mirek }));

/** Where each color starts on the wheel. */
const HUES: [number, string][] = [
  ...([[0, "Red"], [14, "Orange"], [42, "Yellow"], [72, "Green"], [165, "Cyan"], [200, "Blue"]] as [number, string][]),
  ...([[255, "Purple"], [290, "Magenta"], [318, "Pink"], [345, "Red"]] as [number, string][]),
];

/** A color or a white in words. */
function describe({ mode, hue, saturation, mirek }: Look) {
  if (mode === "white") return `${Math.round(1e4 / mirek!) * 100} K`;
  const name = HUES.findLast(([from]) => hue! >= from)![1];
  if (saturation! < 12) return "White";
  return saturation! < 50 ? `Pale ${name.toLowerCase()}` : name;
}

type Props = { light: Light; group: boolean; onChange: (look: Look) => void; onPair: () => void };

/** The controls for one light, or for all of them when `group` is set. */
export default function Stage({ light, group, onChange, onPair }: Props) {
  const current = tabOf(light);
  const [tab, setTab] = useState(current);
  // Follow scenes and changes made on the phone.
  useEffect(() => setTab(current), [current]);
  const ready = light.status === "ready";
  const Link = !ready ? Unplug : light.kind === "pc" && !group ? Cpu : Bluetooth;
  const tabs = (Object.keys(TABS) as Tab[]).filter((tab) => tab !== "effect" || light.effects.length);
  const presets = tab === "white" ? WHITES : COLORS;

  function open(next: Tab) {
    setTab(next);
    if (!isOn(light) || next === current) return;
    if (next === "effect") onChange({ mode: "effect", effect: light.effect || light.effects[0] });
    else if (next === "custom") {
      const custom = findCustom(light.custom, light.modes) ? light.custom : GALLERY[0].id;
      onChange({ mode: "effect", custom });
    } else onChange({ mode: next });
  }

  return (
    <section aria-label={light.name} className="stage" data-running={isOn(light) && light.mode !== "white" && light.mode !== "color"}>
      <header className="stage-head">
        <div className="min-w-0">
          {group ? <h1 className="title">{light.name}</h1> : <NameField key={light.name} light={light} />}
          <p className="meta">
            <Link aria-hidden="true" />
            <Status light={light} group={group} />
          </p>
        </div>
        <Toggle label={light.name} on={isOn(light)} disabled={!ready} onChange={(on) => onChange({ on })} />
      </header>

      {!ready && <Trouble light={light} onPair={onPair} />}

      <div role="group" aria-label="Light mode" className="tabs" style={css({ "--at": tabs.indexOf(tab), "--of": tabs.length })}>
        {tabs.map((mode) => {
          const { label, icon: Icon } = TABS[mode];
          return (
            <button key={mode} type="button" aria-pressed={tab === mode} onClick={() => open(mode)}>
              <Icon aria-hidden="true" />
              {label}
            </button>
          );
        })}
      </div>

      {tab === "music" || tab === "screen" ? (
        <div className="effects follow" key={tab}>
          <Follow light={light} source={tab} disabled={!ready} onChange={onChange} />
        </div>
      ) : tab === "effect" || tab === "custom" ? (
        <div className="effects" key={tab}>
          <div className="sliders">
            <Slider
              label="Brightness"
              icon={<Sun aria-hidden="true" />}
              value={light.brightness}
              disabled={!ready}
              onChange={(brightness) => onChange({ brightness })}
            />
            <Slider
              label="Speed"
              icon={<Gauge aria-hidden="true" />}
              value={light.speed}
              disabled={!ready || light.mode !== "effect"}
              onChange={(speed) => onChange({ speed })}
            />
          </div>
          {tab === "effect" ? (
            <Effects light={light} disabled={!ready} onChange={onChange} />
          ) : (
            <Custom light={light} group={group} disabled={!ready} onChange={onChange} />
          )}
        </div>
      ) : (
        <>
          <Dial light={light} mode={tab} disabled={!ready} onChange={onChange} />
          <div role="group" aria-label={tab === "white" ? "White presets" : "Color presets"} className="presets">
            {presets.map((look) => (
              <button
                key={swatch(look)}
                type="button"
                title={describe(look)}
                aria-label={describe(look)}
                disabled={!ready}
                onClick={() => onChange(look)}
                className="preset"
                style={css({ "--tint": swatch(look) })}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
}

function Status({ light, group }: { light: Light; group: boolean }) {
  if (light.status !== "ready" || light.checking) return <Connection light={light} />;
  if (group) return light.on ? "Controls every light that is on" : "Everything is off";
  if (!light.on) return "Connected, off";
  if (light.mode === "music" || light.mode === "screen") return `Following the ${light.mode}`;
  return light.mode === "effect" ? `Playing ${effectName(light)}` : `Connected, ${describe(light)}`;
}

function NameField({ light }: { light: Light }) {
  function save(input: HTMLInputElement) {
    const name = input.value.trim();
    if (!name || name === light.name) input.value = light.name;
    else
      rename(light, name)
        .then(() => toast("Name saved"))
        .catch((error) => {
          input.value = light.name;
          toast(String(error));
        });
  }
  return (
    <h1>
      <input
        aria-label="Light name"
        title="Click to rename"
        defaultValue={light.name}
        maxLength={32}
        disabled={light.status !== "ready"}
        spellCheck={false}
        onBlur={(event) => save(event.currentTarget)}
        onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        className="title title-input"
      />
    </h1>
  );
}

function Trouble({ light, onPair }: { light: Light; onPair: () => void }) {
  const { id, kind, status, tries, retryAt } = light;
  // The first tries often fail while the computer wakes up, so give advice a little later.
  const stuck = status === "retrying" && tries > 2;
  if (!stuck && (status === "connecting" || status === "retrying"))
    return <div className="progress" role="progressbar" aria-label="Connecting" />;
  const advice = {
    hue: "Check that the bulb has power and is close to this computer. If you removed it from Windows, pair it again.",
    strip: "Check that the strip has power and close its phone app. It talks to one device at a time.",
    pc: "Check that it is plugged in. SteelSeries gear also needs the SteelSeries GG app running.",
  }[kind];
  return (
    <>
      <div className="progress" role="progressbar" aria-label="Connecting" hidden={!stuck} />
      <div className="notice">
        <p>
          {stuck && `Tried ${tries} times. `}
          {status === "unpaired"
            ? "This bulb does not accept this computer yet."
            : status === "unsupported"
              ? "The device connected, but it does not take any commands Glowdesk knows."
              : advice}
        </p>
        {stuck && (
          <button type="button" onClick={() => retryNow(id)} disabled={!retryAt} className="link">
            Try now
          </button>
        )}
        {(status === "unpaired" || (stuck && kind === "hue")) && (
          <button type="button" onClick={onPair} className="link">
            Pair it
          </button>
        )}
      </div>
    </>
  );
}

function Effects({ light, disabled, onChange }: { light: Light; disabled: boolean; onChange: (look: Look) => void }) {
  const groups = effectGroups(light);
  const playing = light.mode === "effect" && !light.custom ? light.effect : 0;
  const [open, setOpen] = useState(() => Math.max(0, groups.findIndex(({ effects }) => effects.some(({ id }) => id === playing))));
  const [search, setSearch] = useState("");
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!groups[open]) return null;
  const every = groups.flatMap(({ effects }) => effects);
  const effects = words.length ? every.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word))) : groups[open].effects;

  return (
    <>
      {every.length > 24 && (
        <label className="search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Search effects"
            placeholder={`Search ${every.length} effects`}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      )}
      {!effects.length && <p className="hint nothing">No effect is called that.</p>}
      {groups.length > 1 && !words.length && (
        <div role="group" aria-label="Effect groups" className="effect-groups">
          {groups.map(({ name, icon: Icon, effects }, index) => (
            <button
              key={name}
              type="button"
              aria-pressed={open === index}
              data-playing={effects.some(({ id }) => id === playing)}
              onClick={() => setOpen(index)}
              className="pill"
            >
              <Icon aria-hidden="true" />
              {name}
            </button>
          ))}
        </div>
      )}
      <div key={open} className="effect-grid">
        {effects.map(({ id, name, icon: Icon }) => (
          <button
            key={id}
            type="button"
            disabled={disabled}
            aria-pressed={playing === id}
            onClick={() => onChange({ mode: "effect", effect: id })}
            className="effect"
          >
            {Icon && <Icon aria-hidden="true" />}
            {name}
            {playing === id && <Bars />}
          </button>
        ))}
      </div>
    </>
  );
}

/** `asked` starts with the question, for when Remove was chosen somewhere else. */
export function RemoveButton({ light, asked = false }: { light: Light; asked?: boolean }) {
  const [confirming, setConfirming] = useState(asked);
  if (!confirming)
    return (
      <button type="button" onClick={() => setConfirming(true)} className="remove">
        <Trash2 aria-hidden="true" />
        Remove light
      </button>
    );
  return (
    <div
      role="group"
      aria-label={`Remove ${light.name}?`}
      className="confirm"
      onKeyDown={(event) => event.key === "Escape" && setConfirming(false)}
    >
      <strong>Remove {light.name}?</strong>
      <p>
        {
          {
            hue: "To use it again, you will have to pair it.",
            strip: "You can add it again later.",
            pc: "Its own effect comes back. The search button next to This computer finds it again.",
          }[light.kind]
        }
      </p>
      <button type="button" autoFocus onClick={() => setConfirming(false)}>
        Keep
      </button>
      <button type="button" className="danger" onClick={() => remove(light).catch((error) => toast(String(error)))}>
        <Trash2 aria-hidden="true" />
        Remove
      </button>
    </div>
  );
}
