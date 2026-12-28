import { useEffect, useState } from "react";
import { effectName } from "./effects.ts";
import type { Light } from "./lights.ts";
import { percent } from "./ui.tsx";

/** What the connection is doing right now, or nothing when it works. */
export function Connection({ light: { status, tries, retryAt, checking } }: { light: Light }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!retryAt) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [retryAt]);

  if (status === "connecting") return "Connecting";
  if (status === "retrying") {
    if (!tries) return "Connection lost, reconnecting";
    return retryAt > now ? `Retrying in ${Math.ceil((retryAt - now) / 1000)} s` : "Retrying now";
  }
  if (status === "unpaired") return "Needs pairing";
  if (status === "unsupported") return "Not supported";
  return checking ? "Checking how smooth it is" : null;
}

/** One line for the list of lights. */
export function Summary({ light }: { light: Light }) {
  if (light.status !== "ready" || light.checking) return <Connection light={light} />;
  if (!light.on) return "Off";
  if (light.mode === "music" || light.mode === "screen") return light.mode === "music" ? "Music" : "Screen";
  return light.mode === "effect" ? effectName(light) : `${percent(light.brightness)}%`;
}
