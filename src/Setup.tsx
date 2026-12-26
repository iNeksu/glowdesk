import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Toggle } from "./Toggle.tsx";

type About = { uninstall: boolean; version: string; installed: boolean; autostart: boolean; folder: string };

function Setup({ about }: { about: About }) {
  const [step, setStep] = useState<"ask" | "busy" | "done">("ask");
  const [error, setError] = useState("");
  const [desktop, setDesktop] = useState(!about.installed);
  const [autostart, setAutostart] = useState(about.autostart);
  const [data, setData] = useState(false);
  const { uninstall, installed, version, folder } = about;

  async function run() {
    setStep("busy");
    setError("");
    try {
      await (uninstall ? invoke("setup_uninstall", { data }) : invoke("setup_install", { desktop, autostart }));
      setStep("done");
    } catch (reason) {
      setError(String(reason));
      setStep("ask");
    }
  }

  const title = uninstall
    ? { ask: "Remove Glowdesk?", busy: "Removing Glowdesk", done: "Glowdesk is gone" }[step]
    : { ask: installed ? "Update Glowdesk" : "Install Glowdesk", busy: "Installing Glowdesk", done: "Glowdesk is ready" }[step];
  const text = uninstall
    ? {
        ask: "Your lights go back to their own effects. Hue bulbs stay paired with this computer.",
        busy: "This takes a moment.",
        done: data ? "Your settings, scenes and effects are deleted too." : "Your settings, scenes and effects are still here if you come back.",
      }[step]
    : {
        ask: installed ? "Your lights, scenes and settings stay as they are." : "Control Bluetooth lights and the LEDs in your computer.",
        busy: "This takes a moment.",
        done: "Find it in the Start menu, or open it now.",
      }[step];

  return (
    <main className="setup" data-step={step} data-removing={uninstall}>
      <header data-tauri-drag-region>
        <button type="button" aria-label="Close" title="Close" disabled={step === "busy"} onClick={() => getCurrentWindow().close()} className="icon-button">
          <X />
        </button>
      </header>
      <div className="setup-lamp" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M17.7 5.7A8.5 8.5 0 1 0 20.5 12H12" pathLength="100" />
          <circle cx="12" cy="12" r="2.6" />
        </svg>
        {step === "done" && <Check />}
      </div>
      <h1>{title}</h1>
      <p role="status">{text}</p>
      {step === "ask" && (
        <div className="setup-choices">
          {uninstall ? (
            <Choice label="Also delete my settings, scenes and effects" on={data} onChange={setData} />
          ) : (
            <>
              <Choice label="Put a shortcut on the desktop" on={desktop} onChange={setDesktop} />
              <Choice label="Start with Windows" on={autostart} onChange={setAutostart} />
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <footer>
        {step === "done" ? (
          <button type="button" autoFocus className="primary" onClick={() => (uninstall ? getCurrentWindow().close() : invoke("setup_open"))}>
            {uninstall ? "Close" : "Open Glowdesk"}
          </button>
        ) : (
          <button type="button" autoFocus className="primary" disabled={step === "busy"} onClick={run}>
            {uninstall ? "Remove" : installed ? "Update" : "Install"}
          </button>
        )}
        {!uninstall && step === "ask" && (
          <small title={folder}>
            Version {version}, in {folder}
          </small>
        )}
      </footer>
    </main>
  );
}

const Choice = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <div>
    <span>{label}</span>
    <Toggle label={label} on={on} onChange={onChange} />
  </div>
);

function Loader() {
  const [about, setAbout] = useState<About>();
  useEffect(() => void invoke<About>("setup_info").then(setAbout), []);
  return about ? <Setup about={about} /> : null;
}
createRoot(document.getElementById("root")!).render(<Loader />);
