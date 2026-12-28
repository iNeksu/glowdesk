import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BookmarkPlus, CircleArrowUp, CircleHelp, Lamp, Lightbulb, Minus, Play, Plus, Power, RefreshCw, RotateCw, Search, Settings as Gear, Square, Timer, TimerOff, Trash2, Undo2, X } from "lucide-react";
import { useEffect, useState } from "react";
import AddLight from "./AddLight.tsx";
import ImportEffect from "./ImportEffect.tsx";
import Help from "./Help.tsx";
import Settings, { InstallButton } from "./Settings.tsx";
import { Summary } from "./Status.tsx";
import { playScene, targetsOf } from "./actions.ts";
import { newest, settingsOpen } from "./background.ts";
import { change, findPcLights, retryNow, useLights, type Light, type Look } from "./lights.ts";
import { addScene, bringBack, capture, hiddenCount, isActive, looksFor, removeScene, replaceScene, savedAs, scenesOf, tintsOf, useScenes, type Scene } from "./scenes.ts";
import type { CustomEffect } from "./engine.ts";
import { useSettings } from "./settings.ts";
import { readShared } from "./share.ts";
import Stage, { RemoveButton } from "./Stage.tsx";
import Live from "./Live.tsx";
import { MenuHost, menuOf } from "./Menu.tsx";
import { css, isOn, KindIcon, Orb, Replace, toast, Toasts, Toggle } from "./ui.tsx";

const ALL = "all";

/** One light that stands for all of them, so the same controls work for the group. */
function together(ready: Light[]): Light | undefined {
  const lead = ready.find((light) => light.on) ?? ready[0];
  if (!lead) return undefined;
  const mirekRange: [number, number] = [
    Math.max(...ready.map((light) => light.mirekRange[0])),
    Math.min(...ready.map((light) => light.mirekRange[1])),
  ];
  const mode = lead.mode === "effect" && !lead.custom ? "color" : lead.mode;
  return { ...lead, id: ALL, name: "All lights", mode, mirekRange, effect: 0, modes: "", effects: [] };
}

export default function App() {
  const lights = useLights();
  const { accent, showScenes } = useSettings();
  const settingsShown = settingsOpen.use();
  const [selected, setSelected] = useState(ALL);
  /** The light to ask about removing. The count asks again after an answer of Keep. */
  const [removing, setRemoving] = useState({ id: "", count: 0 });
  const [adding, setAdding] = useState(false);
  const [helping, setHelping] = useState(false);
  /** An effect from a link that Glowdesk was opened with. */
  const [shared, setShared] = useState<CustomEffect>();
  useEffect(() => {
    const open = async () => {
      const link = await invoke<string | null>("opened_link");
      if (!link) return;
      const effect = await readShared(link);
      if (effect) setShared(effect);
      else toast("That link does not hold a Glowdesk effect");
    };
    open();
    const listening = listen("link", open);
    return () => void listening.then((stop) => stop());
  }, []);
  const ready = lights.filter((light) => light.status === "ready");
  const lit = ready.filter((light) => light.on);
  const single = lights.find(({ id }) => id === selected) ?? (lights.length === 1 ? lights[0] : undefined);
  const shown = single ?? together(ready) ?? lights[0];
  const group = shown?.id === ALL;
  /** The window takes its colors from these. */
  const following = accent !== "light" ? [] : shown && !group && isOn(shown) ? [shown] : lit;
  const setAll = (look: Look) => (lit.length ? lit : ready).forEach((light) => change(light.id, look));
  const turnAll = (on: boolean) => ready.forEach((light) => change(light.id, { on }));

  const onChange = (look: Look) => {
    if (!group) change(shown.id, look);
    else if (look.on !== undefined) turnAll(look.on);
    else setAll(look);
  };

  const row = (light: Light) => (
    <li
      key={light.id}
      className="light-row"
      data-selected={shown === light}
      onContextMenu={menuOf(light.name, () => [
        { label: "Open", icon: <Lightbulb />, run: () => setSelected(light.id) },
        light.status === "retrying"
          ? { label: "Try again now", icon: <RotateCw />, run: () => retryNow(light.id) }
          : {
              label: isOn(light) ? "Turn off" : "Turn on",
              icon: <Power />,
              disabled: light.status !== "ready",
              run: () => change(light.id, { on: !isOn(light) }),
            },
        {
          ...{ label: "Remove light", icon: <Trash2 />, danger: true },
          run: () => {
            setSelected(light.id);
            setRemoving(({ count }) => ({ id: light.id, count: count + 1 }));
          },
        },
      ])}
    >
      <button type="button" aria-pressed={shown === light} onClick={() => setSelected(light.id)}>
        <Orb light={light} busy={light.status === "connecting" || light.status === "retrying" || light.checking}>
          <KindIcon kind={light.kind} />
        </Orb>
        <span className="row-text">
          <span>{light.name}</span>
          <small data-warn={["retrying", "unpaired", "unsupported"].includes(light.status)}>
            <Summary light={light} />
          </small>
        </span>
      </button>
      <Toggle
        label={light.name}
        on={isOn(light)}
        disabled={light.status !== "ready"}
        onChange={(on) => change(light.id, { on })}
      />
    </li>
  );

  return (
    <Live
      className="app"
      lights={following}
      idle={accent !== "light" ? accent : undefined}
      every={10}
      data-lit={lit.length > 0}
    >
      <Live className="aura" lights={following} idle={accent !== "light" ? accent : undefined} aria-hidden="true" />
      <TitleBar onHelp={() => setHelping(true)} />
      {shown ? (
        <main className="layout" data-scenes={showScenes} hidden={settingsShown}>
          <nav aria-label="Lights" className="sidebar">
            <header className="section-head">
              <h2>Lights</h2>
              <button type="button" aria-label="Add a light" title="Add a light" onClick={() => setAdding(true)} className="icon-button">
                <Plus />
              </button>
            </header>
            <ul className="light-list">
              {lights.length > 1 && (
                <li
                  className="light-row"
                  data-selected={group}
                  onContextMenu={menuOf("All lights", () => [
                    { label: "Turn all on", icon: <Lightbulb />, disabled: !ready.length, run: () => turnAll(true) },
                    { label: "Turn all off", icon: <Power />, disabled: !lit.length, run: () => turnAll(false) },
                  ])}
                >
                  <button type="button" aria-pressed={group} onClick={() => setSelected(ALL)}>
                    <Live as="span" lights={lit} every={10} className="orb stack">
                      <Lamp aria-hidden="true" />
                    </Live>
                    <span className="row-text">
                      <span>All lights</span>
                      <small>{lit.length ? `${lit.length} of ${lights.length} on` : "Off"}</small>
                    </span>
                  </button>
                  <Toggle label="All lights" on={lit.length > 0} disabled={!ready.length} onChange={turnAll} />
                </li>
              )}
              {lights.filter(({ kind }) => kind !== "pc").map(row)}
            </ul>
            <header className="section-head pc-head">
              <h2>This computer</h2>
              <button
                type="button"
                aria-label="Look for lights in this computer"
                title="Look for lights in this computer"
                onClick={() => findPcLights(true).then((count) => toast(count ? `Found ${count} more` : "Nothing new found"))}
                className="icon-button"
              >
                <Search />
              </button>
            </header>
            <ul className="light-list">{lights.filter(({ kind }) => kind === "pc").map(row)}</ul>
            <footer className="sidebar-foot">
              <SleepTimer disabled={!lit.length} onEnd={() => turnAll(false)} />
              {!group && (
                <RemoveButton
                  key={`${shown.id} ${removing.id === shown.id && removing.count}`}
                  light={shown}
                  asked={removing.id === shown.id}
                />
              )}
            </footer>
          </nav>
          <Stage key={shown.id} light={shown} group={group} onChange={onChange} onPair={() => setAdding(true)} />
          {showScenes && <Scenes ready={ready} selected={group ? undefined : shown} only={lights.length === 1} />}
        </main>
      ) : (
        <main className="empty" hidden={settingsShown}>
          <span className="empty-orb">
            <KindIcon kind="hue" />
          </span>
          <h1 className="title">Bring in your first light</h1>
          <p>Turn on a Philips Hue bulb or a Bluetooth LED strip and keep it close to this computer.</p>
          <button type="button" onClick={() => setAdding(true)} className="primary">
            <Search aria-hidden="true" />
            Find lights
          </button>
        </main>
      )}
      {settingsShown && <Settings onClose={() => settingsOpen.set(false)} />}
      {adding && <AddLight onClose={() => setAdding(false)} />}
      {helping && <Help onClose={() => setHelping(false)} />}
      {shared && <ImportEffect key={shared.id} effect={shared} onClose={() => setShared(undefined)} />}
      <Toasts />
      <MenuHost />
    </Live>
  );
}

function TitleBar({ onHelp }: { onHelp: () => void }) {
  const win = getCurrentWindow();
  const release = newest.use();
  return (
    <header className="titlebar" data-tauri-drag-region>
      <span className="wordmark">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M17.7 5.7A8.5 8.5 0 1 0 20.5 12H12" />
          <circle cx="12" cy="12" r="2.6" />
        </svg>
        Glowdesk
      </span>
      {release && <UpdateNote version={release.version} />}
      <button type="button" aria-label="Settings" title="Settings" onClick={() => settingsOpen.set(!settingsOpen.get())} className="help-button">
        <Gear />
      </button>
      <button type="button" aria-label="Help" title="Help" onClick={onHelp} className="help-button">
        <CircleHelp />
      </button>
      <button type="button" aria-label="Minimize" onClick={() => win.minimize()}>
        <Minus />
      </button>
      <button type="button" aria-label="Maximize or restore" onClick={() => win.toggleMaximize()}>
        <Square />
      </button>
      <button type="button" aria-label="Close to tray" title="Close to tray, lights stay connected" className="close" onClick={() => win.close()}>
        <X />
      </button>
    </header>
  );
}

function UpdateNote({ version }: { version: string }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="update-note">
      <button type="button" aria-expanded={asking} onClick={() => setAsking(!asking)}>
        <CircleArrowUp aria-hidden="true" />
        {version} is out
      </button>
      {asking && (
        <div>
          <p>Glowdesk closes for a few seconds and opens again. Your lights and settings stay.</p>
          <InstallButton />
        </div>
      )}
    </div>
  );
}

function SleepTimer({ disabled, onEnd }: { disabled: boolean; onEnd: () => void }) {
  const [timer, setTimer] = useState<{ end: number; minutes: number } | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!timer) return;
    if (now >= timer.end) {
      onEnd();
      setTimer(null);
      toast("Sleep timer turned the lights off");
      return;
    }
    const tick = setTimeout(() => setNow(Date.now()), Math.min(1000, timer.end - Date.now()));
    return () => clearTimeout(tick);
  }, [timer, now]);

  if (timer) {
    const left = Math.max(0, timer.end - now);
    return (
      <div className="timer">
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <circle cx="18" cy="18" r="15" />
          <circle cx="18" cy="18" r="15" pathLength="100" strokeDasharray={`${(left / (timer.minutes * 60_000)) * 100} 200`} />
        </svg>
        <span className="row-text">
          <span>Lights off in {Math.ceil(left / 60_000)} min</span>
          <small>At {new Date(timer.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</small>
        </span>
        <button type="button" aria-label="Cancel sleep timer" title="Cancel" onClick={() => setTimer(null)} className="icon-button">
          <TimerOff />
        </button>
      </div>
    );
  }
  return (
    <div role="group" aria-label="Sleep timer, minutes" className="timer-choices">
      <Timer aria-hidden="true" />
      <span>Sleep</span>
      {[15, 30, 60, 120].map((minutes) => (
        <button
          key={minutes}
          type="button"
          disabled={disabled}
          title={`Turn everything off in ${minutes} minutes`}
          aria-label={`${minutes} minutes`}
          onClick={() => {
            setNow(Date.now());
            setTimer({ end: Date.now() + minutes * 60_000, minutes });
          }}
        >
          {minutes < 60 ? `${minutes} m` : `${minutes / 60} h`}
        </button>
      ))}
    </div>
  );
}

/** Each light has its own saved scenes, and so does All lights. */
function Scenes({ ready, selected, only }: { ready: Light[]; selected?: Light; only: boolean }) {
  useScenes();
  const targets = selected ? ready.filter(({ id }) => id === selected.id) : ready;
  const deleted = hiddenCount();
  const [naming, setNaming] = useState(false);
  /** The scene to ask about, and whether its name was typed again. */
  const [taken, setTaken] = useState<Scene | null>(null);
  useEffect(() => setTaken(null), [selected?.id]);

  const card = (scene: Scene) => {
    const lights = selected ? targets : targetsOf(scene, ready);
    const Icon = scene.icon;
    const first = scene.looks?.[0] ?? Object.values(scene.byLight!).find((look) => look.on);
    const remove = () => toast(`Deleted ${scene.name}`, removeScene(scene));
    const usable = (lights: Light[]) => looksFor(scene, lights).length > 0;
    return (
      <li
        key={scene.id}
        className="saved"
        onContextMenu={menuOf(scene.name, () => [
          { label: "Use this scene", icon: <Play />, disabled: !usable(lights), run: () => playScene(scene, lights) },
          !!selected && !only && !!scene.looks && { label: "Use on all lights", icon: <Lamp />, disabled: !ready.length, run: () => playScene(scene) },
          !scene.looks && {
            ...{ label: "Replace with how it looks now", icon: <RefreshCw />, disabled: !targets.length },
            run: () => {
              setNaming(false);
              setTaken(scene);
            },
          },
          { label: "Delete", icon: <Trash2 />, danger: true, run: remove },
        ])}
      >
        <button
          type="button"
          disabled={!usable(lights)}
          aria-pressed={isActive(scene, lights)}
          onClick={() => playScene(scene, lights)}
          className="scene"
          style={css({ "--tints": tintsOf(scene).join(", "), "--dim": first?.brightness ?? 254 })}
        >
          <span aria-hidden="true" className="scene-art">
            {Icon && <Icon />}
          </span>
          <span className="line-clamp-2">{scene.name}</span>
        </button>
        <button type="button" aria-label={`Delete scene ${scene.name}`} title="Delete" onClick={remove} className="icon-button">
          <X />
        </button>
      </li>
    );
  };

  const saveLabel = selected ? `Save how ${selected.name} looks now` : "Save how all lights look now";
  return (
    <section aria-label="Scenes" className="scenes">
      <header className="section-head">
        <h2>Scenes</h2>
        <small>{selected ? selected.name : "All lights"}</small>
        <button
          type="button"
          aria-label={`${saveLabel} as a scene`}
          title={saveLabel}
          aria-expanded={naming}
          disabled={!targets.length}
          onClick={() => {
            setTaken(null);
            setNaming(!naming);
          }}
          className="icon-button"
        >
          <BookmarkPlus />
        </button>
      </header>
      {naming && (
        <form
          className="name-scene"
          onSubmit={(event) => {
            event.preventDefault();
            const name = String(new FormData(event.currentTarget).get("name")).trim();
            if (!name) return;
            setNaming(false);
            const old = savedAs(name, selected?.id);
            if (old) return setTaken(old);
            addScene({ id: crypto.randomUUID(), name, byLight: capture(targets), light: selected?.id });
            toast(`Saved ${name}`);
          }}
        >
          <input
            name="name"
            autoFocus
            required
            maxLength={24}
            placeholder="Name this look"
            aria-label="Scene name"
            onKeyDown={(event) => event.key === "Escape" && setNaming(false)}
          />
          <button className="primary">Save</button>
        </form>
      )}
      {taken && (
        <Replace
          key={taken.id}
          name={taken.name}
          onCancel={() => setTaken(null)}
          onReplace={() => {
            // With one light left, a scene for all lights can be in the list too.
            toast(`Replaced ${taken.name}`, replaceScene(taken, { ...taken.byLight, ...capture(targets) }));
            setTaken(null);
          }}
        >
          It takes on how {selected ? selected.name : "all lights"} {selected ? "looks" : "look"} now. Claps and automations that use it keep working.
        </Replace>
      )}
      <ul className="scene-grid">
        {scenesOf(selected?.id, only).map(card)}
        {deleted > 0 && (
          <li className="bring-back">
            <button type="button" className="link" onClick={bringBack}>
              <Undo2 aria-hidden="true" />
              Bring back {deleted} deleted
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}
