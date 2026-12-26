import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SignalHigh,
  SignalLow,
  SignalMedium,
  Smartphone,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { add, remove, useLights, type Light } from "./lights.ts";
import { KindIcon, Orb } from "./ui.tsx";

type Found = Pick<Light, "id" | "kind" | "name"> & { signal: number; known: boolean };

const SUPPORTED = [
  "Philips Hue bulbs with Bluetooth",
  "MELK and ELK-BLEDOM (duoCo Strip, Lotus Lantern)",
  "LEDBLE, JACKYLED and X-Rocker",
  "Triones and LEDBlue (Happy Lighting)",
  "BJ_LED (MohuanLED)",
  "SP110E, SP602E and SP608E for ARGB strips",
  "Govee strips with older Bluetooth firmware",
  "DMRRBA lamps",
];

const Signal = ({ level }: { level: number }) => {
  const [Icon, text] =
    level > -60 ? [SignalHigh, "Strong signal"] : level > -78 ? [SignalMedium, "Fair signal"] : [SignalLow, "Weak signal"];
  return (
    <>
      <Icon aria-hidden="true" />
      {text}
    </>
  );
};

export default function AddLight({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lights = useLights();
  const [hidden] = useState(() => lights.filter(({ status }) => status === "ready").map(({ id }) => id));
  const [found, setFound] = useState<Found[]>([]);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [bulb, setBulb] = useState<Found | null>(null);
  const [step, setStep] = useState<"guide" | "pairing" | "done">("guide");

  async function scan() {
    setScanning(true);
    setError("");
    setFound([]);
    try {
      await invoke("scan");
    } catch (e) {
      setError(String(e));
    }
    setScanning(false);
  }

  useEffect(() => {
    dialog.current!.showModal();
    const unlisten = listen<Found>("found", ({ payload }) =>
      setFound((found) => [...found.filter(({ id }) => id !== payload.id), payload]),
    );
    unlisten.then(scan);
    return () => void unlisten.then((stop) => stop());
  }, []);

  async function pair(bulb: Found) {
    setStep("pairing");
    setError("");
    try {
      await invoke("pair", { id: bulb.id });
      add(bulb);
      setStep("done");
    } catch (e) {
      setError(String(e));
      setStep("guide");
    }
  }

  function back() {
    setBulb(null);
    setStep("guide");
    setError("");
  }

  const fresh = found.filter(({ id }) => !hidden.includes(id));
  const known = fresh.filter((light) => light.known);
  const others = fresh.filter((light) => !light.known).sort((a, b) => b.signal - a.signal);

  const row = (device: Found) => {
    const light = lights.find(({ id }) => id === device.id);
    const busy = light?.status === "connecting";
    return (
      <li key={device.id} className="found">
        <Orb light={light} busy={busy}>
          <KindIcon {...device} />
        </Orb>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{device.name || `Unnamed ${device.id.slice(-4)}`}</p>
          <p className="meta">
            {light?.status === "unsupported" ? "Not a light Glowdesk can control" : <Signal level={device.signal} />}
          </p>
        </div>
        {light?.status === "ready" ? (
          <span className="added">
            <Check aria-hidden="true" />
            Added
          </span>
        ) : light?.status === "unsupported" ? (
          <button type="button" className="link" onClick={() => remove(light)}>
            Forget
          </button>
        ) : (
          <button
            type="button"
            className="primary"
            disabled={busy}
            aria-label={`Add ${device.name || device.id}`}
            onClick={() => (device.kind === "hue" ? setBulb(device) : add(device))}
          >
            {busy ? "Connecting" : "Add"}
          </button>
        )}
      </li>
    );
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="add-title" className="sheet">
      <header className="flex items-center gap-2">
        {bulb && step === "guide" && (
          <button type="button" aria-label="Back to found lights" onClick={back} className="icon-button">
            <ArrowLeft />
          </button>
        )}
        <h2 id="add-title" className="title flex-1">
          {bulb ? `Pair ${bulb.name || "bulb"}` : "Add a light"}
        </h2>
        <button type="button" aria-label="Close" onClick={() => dialog.current!.close()} className="icon-button">
          <X />
        </button>
      </header>

      {bulb ? (
        <div className="mt-4">
          <Orbit busy={step === "pairing"} done={step === "done"} />
          {step === "done" ? (
            <div className="text-center">
              <p className="font-medium">Paired. The bulb is ready to use.</p>
              <button type="button" onClick={() => dialog.current!.close()} className="primary mt-4">
                Done
              </button>
            </div>
          ) : (
            <>
              <ol className="steps">
                <li>
                  <Smartphone aria-hidden="true" />
                  <span>On your phone, open the Philips Hue app and go to Settings.</span>
                </li>
                <li>
                  <Settings aria-hidden="true" />
                  <span>
                    Open Voice assistants, then Amazon Alexa or Google Home, and tap Make discoverable. You do not need an
                    account.
                  </span>
                </li>
                <li>
                  <Link2 aria-hidden="true" />
                  <span>Pair here right away. The bulb stops accepting new devices after a short time.</span>
                </li>
              </ol>
              <p className="hint">A new or freshly reset bulb is already discoverable, so skip to the last step.</p>
              <button type="button" disabled={step === "pairing"} onClick={() => pair(bulb)} className="primary wide">
                {step === "pairing" ? "Pairing, keep the bulb on" : "Pair now"}
              </button>
              {step === "pairing" && <div className="progress mt-3" role="progressbar" aria-label="Pairing" />}
            </>
          )}
        </div>
      ) : (
        <>
          <Radar scanning={scanning} count={known.length} />
          <ul className="space-y-1.5">{known.map(row)}</ul>
          <p role="status" className="sr-only">
            {scanning ? "Looking for lights" : `${known.length} new lights found`}
          </p>
          {!scanning && known.length === 0 && !error && (
            <ul className="help">
              <li>Check that the light has power and is close to this computer.</li>
              <li>Close the strip's phone app. A strip connected to a phone is hidden from this computer.</li>
              <li>
                A strip that only has an infrared remote has no Bluetooth. Swap its small control box for a Bluetooth one
                and the strip itself can stay.
              </li>
            </ul>
          )}
          {others.length > 0 && (
            <details className="fold">
              <summary>
                <ChevronDown aria-hidden="true" />
                Not listed? Try another device nearby ({others.length})
              </summary>
              <p className="hint">
                Glowdesk connects and checks whether it knows the controller. Pick only a device that is yours.
              </p>
              <ul className="space-y-1.5">{others.map(row)}</ul>
            </details>
          )}
          <details className="fold">
            <summary>
              <ChevronDown aria-hidden="true" />
              What works with Glowdesk
            </summary>
            <ul className="help">
              {SUPPORTED.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </details>
          <button type="button" onClick={scan} disabled={scanning} className="ghost mt-3">
            <RefreshCw aria-hidden="true" className={scanning ? "animate-spin" : ""} />
            {scanning ? "Scanning" : "Scan again"}
          </button>
        </>
      )}
      <p role="alert" className="alert">
        {error}
      </p>
    </dialog>
  );
}

const Radar = ({ scanning, count }: { scanning: boolean; count: number }) => (
  <div className="radar" data-scanning={scanning}>
    <span className="radar-dish">
      <i />
      <i />
      {scanning ? <Search aria-hidden="true" /> : count ? <Check aria-hidden="true" /> : <Search aria-hidden="true" />}
    </span>
    <div className="flex-1">
      <p className="font-medium">
        {scanning ? "Looking for lights" : count ? `Found ${count} new` : "No new lights found"}
      </p>
      <div className="scan-bar" aria-hidden="true" />
    </div>
  </div>
);

const Orbit = ({ busy, done }: { busy: boolean; done: boolean }) => (
  <div className="link-up" data-busy={busy} data-done={done} aria-hidden="true">
    <span>
      <Smartphone />
    </span>
    <i />
    <span>{done ? <Check /> : <Plus />}</span>
    <i />
    <span>
      <KindIcon kind="hue" />
    </span>
  </div>
);
