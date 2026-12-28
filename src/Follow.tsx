import { invoke } from "@tauri-apps/api/core";
import { ArrowLeftRight, AudioLines, ChartNoAxesColumn, Drum, HeartPulse, Monitor, Sun, Waves } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AREAS, MUSIC, onShown, OWN, PALETTE_NAMES, paletteOf, SCREEN, shownBy, STYLES, type MusicLook, type ScreenLook } from "./follow.ts";
import { all, type Light, type Look } from "./lights.ts";
import { gradient } from "./live.ts";
import { isOn, Slider, Toggle, css } from "./ui.tsx";

const STYLE_ICONS = { spectrum: AudioLines, pulse: HeartPulse, meter: ChartNoAxesColumn, beat: Drum };

type Props = { light: Light; source: "music" | "screen"; disabled: boolean; onChange: (look: Look) => void };

/** The settings of a light that follows the music or the screen. Every light has its own. */
export default function Follow({ light, source, disabled, onChange }: Props) {
  const music: MusicLook = { ...MUSIC, ...light.music };
  const screen: ScreenLook = { ...SCREEN, ...light.screen };
  const setMusic = (changes: Partial<MusicLook>) => onChange({ mode: "music", music: { ...music, ...changes } });
  const setScreen = (changes: Partial<ScreenLook>) => onChange({ mode: "screen", screen: { ...screen, ...changes } });
  const now = source === "music" ? music : screen;
  const set = source === "music" ? setMusic : setScreen;

  return (
    <>
      <div className="sliders">
        <Slider
          label="Brightness"
          icon={<Sun aria-hidden="true" />}
          value={light.brightness}
          disabled={disabled}
          onChange={(brightness) => onChange({ brightness })}
        />
        <Slider
          label="Smooth"
          icon={<Waves aria-hidden="true" />}
          min={0}
          max={100}
          value={now.smooth}
          text={`${now.smooth}%`}
          disabled={disabled}
          onChange={(smooth) => set({ smooth })}
        />
      </div>
      <FollowScreen light={light} source={source} />
      {source === "music" ? (
        <>
          <div role="group" aria-label="How it follows the music" className="follow-styles">
            {(Object.keys(STYLES) as MusicLook["style"][]).map((style) => {
              const Icon = STYLE_ICONS[style];
              return (
                <button
                  key={style}
                  type="button"
                  className="effect"
                  disabled={disabled}
                  aria-pressed={light.mode === "music" && music.style === style}
                  onClick={() => setMusic({ style })}
                >
                  <Icon aria-hidden="true" />
                  <span>
                    {STYLES[style].label}
                    <small>{STYLES[style].help}</small>
                  </span>
                </button>
              );
            })}
          </div>
          <div role="group" aria-label="Colors" className="follow-palettes">
            {[...PALETTE_NAMES, OWN].map((name) => {
              const label = name === OWN ? "Own color" : name;
              const colors = paletteOf(name, light).map((rgb) => `rgb(${rgb.join(" ")})`);
              return (
                <button
                  key={name}
                  type="button"
                  title={name === OWN ? "The color this light has in the Color tab" : undefined}
                  disabled={disabled}
                  aria-pressed={music.palette === name}
                  onClick={() => setMusic({ palette: name })}
                  style={css({ "--art": gradient(colors, "to right") })}
                >
                  <i aria-hidden="true" />
                  {label}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <div role="group" aria-label="Part of the screen" className="follow-areas">
            {(Object.keys(AREAS) as ScreenLook["area"][]).map((area) => (
              <button
                key={area}
                type="button"
                data-area={area}
                disabled={disabled}
                aria-pressed={screen.area === area}
                onClick={() => setScreen({ area })}
              >
                {AREAS[area].label}
              </button>
            ))}
          </div>
          <Monitors value={screen.monitor} disabled={disabled} onChange={(monitor) => setScreen({ monitor })} />
        </>
      )}
      {(light.points ?? 1) > 1 && (
        <div className="follow-row">
          <ArrowLeftRight aria-hidden="true" />
          <span>Start from the other end</span>
          <Toggle label="Start from the other end" on={now.reverse} disabled={disabled} onChange={(reverse) => set({ reverse })} />
        </div>
      )}
      <p className="hint">
        {source === "music"
          ? "Glowdesk listens to what this computer plays, so it needs no microphone. The sound is never recorded or sent."
          : "Pick the part of the screen that is closest to this light. The picture is never saved or sent. Some streaming services show up black, because they block it."}
        {light.kind === "hue" && " A Hue bulb changes a few times a second, so it follows more slowly than LEDs."}
      </p>
    </>
  );
}

function Monitors({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (id: string) => void }) {
  const [found, setFound] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => void invoke<typeof found>("monitors").then((list) => setFound(list ?? []), () => {}), []);
  if (found.length < 2 && !value) return null;
  return (
    <label className="follow-row">
      <Monitor aria-hidden="true" />
      <span>Screen</span>
      <select className="field" value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)}>
        <option value="">Main screen</option>
        {value && !found.some(({ id }) => id === value) && <option value={value}>Not connected</option>}
        {found.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What the light shows at this moment. For all lights, it is the first one that follows. */
function FollowScreen({ light, source }: { light: Light; source: "music" | "screen" }) {
  const screen = useRef<HTMLDivElement>(null);
  const [quiet, setQuiet] = useState(false);
  const real = all().find(({ id }) => id === light.id) ?? all().find((other) => isOn(other) && other.mode === source);
  const following = !!real && isOn(real) && real.mode === source;
  const id = real?.id ?? "";

  useEffect(() => {
    const paint = () => {
      const now = following ? shownBy(id) : undefined;
      const colors = (now?.colors ?? []).map((rgb) => `rgb(${rgb.join(" ")})`);
      screen.current!.style.setProperty("--art", colors.length ? gradient(colors, "to right") : "none");
      setQuiet(!!now?.quiet);
    };
    paint();
    return onShown(paint);
  }, [id, following]);

  const status = !following
    ? "Click a choice below to start"
    : quiet
      ? source === "music"
        ? "Waiting for sound"
        : "Waiting for the picture"
      : "Following now";
  return (
    <div ref={screen} className="screen" data-bulb={(real ?? light).kind === "hue"}>
      <div className="screen-glow" aria-hidden="true" />
      <div className="screen-leds" aria-hidden="true" />
      <p role="status">
        <strong>{source === "music" ? "Music" : "Screen"}</strong>
        {status}
      </p>
    </div>
  );
}
