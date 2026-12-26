import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AppWindow, Power, Settings as Gear, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { TrayRequest, TrayState } from "./background.ts";
import { applyAppearance } from "./theme.ts";
import { css, KindIcon, Slider, Toggle } from "./ui.tsx";

const ask = (request: TrayRequest) => emitTo("main", "tray", request);
/** The gap around the menu, where its rounded corners show the desktop. */
const GAP = 16;
const close = () => getCurrentWindow().hide();

/** The menu next to the clock. The main window does the work, this one only shows and asks. */
function Tray() {
  const [state, setState] = useState<TrayState>();
  const [opened, setOpened] = useState({ count: 0, below: false, room: 700 });
  const menu = useRef<HTMLElement>(null);
  const zoom = (state?.look.size ?? 100) / 100;
  // Many lights get a second column before the list has to scroll.
  const width = (state?.lights.length ?? 0) > 6 ? 480 : 300;
  useEffect(() => {
    const stops = [
      listen<TrayState>("state", ({ payload }) => {
        applyAppearance(payload.look);
        setState(payload);
      }),
      listen<{ below: boolean; room: number }>("opened", ({ payload }) => {
        setOpened(({ count }) => ({ count: count + 1, ...payload }));
        // An effect may show other colors by now.
        ask({ type: "hello" });
      }),
    ];
    ask({ type: "hello" });
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && close();
    addEventListener("keydown", onKey);
    return () => {
      stops.forEach((stop) => stop.then((run) => run()));
      removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => void getCurrentWebview().setZoom(zoom), [zoom]);
  // The window follows the size of its contents.
  useEffect(() => {
    if (!menu.current) return;
    const fit = () =>
      invoke("fit_menu", { width: (width + GAP) * zoom, height: (menu.current!.offsetHeight + GAP) * zoom });
    const observer = new ResizeObserver(fit);
    observer.observe(menu.current);
    return () => observer.disconnect();
  }, [zoom, width, opened.count, !state]);

  if (!state) return null;
  const { lights, scenes, look } = state;
  const ready = lights.filter((light) => light.ready);
  const lit = ready.filter((light) => light.on);
  const tint = look.accent === "light" ? (lit[0]?.tint ?? "rgb(148 156 176)") : look.accent;
  /** Shows a change at once. The main window answers with the real state a moment later. */
  const expect = (changes: Partial<TrayState["lights"][number]>, which = (_: TrayState["lights"][number]) => true) =>
    setState({ ...state, lights: lights.map((light) => (light.ready && which(light) ? { ...light, ...changes } : light)) });
  const show = (settings = false) => {
    if (settings) ask({ type: "settings" });
    invoke("open_window");
    close();
  };

  return (
    <main ref={menu} className="tray" key={opened.count} data-below={opened.below} style={css({ "--light": tint, "--width": `${width}px`, "--room": `${opened.room / zoom}px` })} aria-label="Glowdesk menu">
      <header className="tray-head">
        <span className="row-text">
          <strong>{lit.length ? `${lit.length} of ${lights.length} on` : lights.length ? "All lights are off" : "No lights yet"}</strong>
        </span>
        <Toggle label="All lights" on={lit.length > 0} disabled={!ready.length} onChange={(on) => {
            expect({ on });
            ask({ type: "all", on });
          }} />
      </header>
      {lit.length > 0 && (
        <Slider
          label="Brightness"
          icon={<Sun aria-hidden="true" />}
          value={lit[0].brightness}
          onChange={(brightness) => {
            expect({ brightness }, (light) => light.on);
            ask({ type: "brightness", brightness });
          }}
        />
      )}
      <ul className="tray-lights">
        {lights.map(({ id, name, kind, on, ready, art }) => (
          <li key={id} style={css({ "--art": art })}>
            <i data-on={on}>
              <KindIcon kind={kind} />
            </i>
            <span className="row-text">
              <span>{name}</span>
            </span>
            <Toggle label={name} on={on} disabled={!ready} onChange={(on) => {
                expect({ on }, (light) => light.id === id);
                ask({ type: "light", id, on });
              }} />
          </li>
        ))}
      </ul>
      <ul className="tray-scenes" aria-label="Scenes">
        {scenes.map(({ id, name, art }) => (
          <li key={id}>
            <button type="button" title={name} disabled={!ready.length} onClick={() => ask({ type: "scene", id })}>
              <i style={{ background: art }} />
              <span>{name}</span>
            </button>
          </li>
        ))}
      </ul>
      <footer className="tray-foot">
        <button type="button" onClick={() => show()}>
          <AppWindow aria-hidden="true" />
          Open
        </button>
        <button type="button" onClick={() => show(true)}>
          <Gear aria-hidden="true" />
          Settings
        </button>
        <button type="button" onClick={() => invoke("quit")}>
          <Power aria-hidden="true" />
          Quit
        </button>
      </footer>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Tray />);
