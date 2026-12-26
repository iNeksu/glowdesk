import { Bookmark, CircleHelp, ClipboardPaste, Copy, Droplet, Pencil, Play, Plus, Rainbow, RefreshCw, Trash2, Waves } from "lucide-react";
import { useState } from "react";
import EffectScreen from "./EffectScreen.tsx";
import EffectEditor, { copyEffect, removeEffect } from "./EffectEditor.tsx";
import Help from "./Help.tsx";
import { menuOf } from "./Menu.tsx";
import { artOf } from "./Preview.tsx";
import { findCustom, readEffect, storeOwn, useOwn } from "./custom.ts";
import { newMotion, type CustomEffect } from "./engine.ts";
import { GALLERY, runsAlong } from "./gallery.ts";
import { check, type Light, type Look } from "./lights.ts";
import { Bars, isOn, toast } from "./ui.tsx";

const BLANK: CustomEffect = {
  ...{ id: "", name: "", kind: "visual", order: "forward", path: "direct", repeat: 0, soften: 0, spread: 0 },
  stops: [260, 330, 200].map((hue) => ({ hue, saturation: 90, brightness: 90, seconds: 4, hold: 0, ease: "smooth" })),
  motions: [{ ...newMotion("breathe"), on: false }],
};

type Props = { light: Light; group: boolean; disabled: boolean; onChange: (look: Look) => void };

/** Effects that Glowdesk plays itself: the user's own first, then the ones it comes with. */
export default function Custom({ light, group, disabled, onChange }: Props) {
  const own = useOwn();
  const [editing, setEditing] = useState<CustomEffect | null>(null);
  /** The effect under the pointer or with the focus. */
  const [shown, setShown] = useState<CustomEffect | null>(null);
  const [pasting, setPasting] = useState(false);
  const [helping, setHelping] = useState(false);
  const playing = light.mode === "effect" ? light.custom : "";
  const suits = (effect: CustomEffect) => effect.kind !== "list" || effect.modes === light.modes;

  const gallery = GALLERY.filter(suits);
  // What shows several colors at once comes first. Only a MELK strip has built-in modes that do.
  const moving = (effect: CustomEffect) => (effect.kind === "list" && effect.modes === "melk") || ((light.points ?? 1) > 1 && runsAlong(effect));
  const rainbow = (effect: CustomEffect) => moving(effect) && /rainbow/i.test(effect.name);
  const groups = [
    { name: "Yours", icon: Bookmark, effects: own.filter(suits) },
    { name: "Rainbows", icon: Rainbow, effects: gallery.filter(rainbow) },
    { name: "Several colors at once", icon: Waves, effects: gallery.filter((effect) => moving(effect) && !rainbow(effect)) },
    { name: "One color at a time", icon: Droplet, effects: gallery.filter((effect) => !moving(effect)) },
  ].filter(({ effects }) => effects.length);

  const card = (effect: CustomEffect, action: string, start: CustomEffect) => (
    <li
      key={effect.id}
      className="saved"
      onPointerEnter={() => setShown(effect)}
      onFocus={() => setShown(effect)}
      onContextMenu={menuOf(effect.name, () => [
        { label: "Play", icon: <Play />, disabled, run: () => onChange({ mode: "effect", custom: effect.id }) },
        { label: own.includes(effect) ? "Edit" : "Make my own version", icon: <Pencil />, run: () => setEditing(start) },
        { label: "Copy as text", icon: <Copy />, run: () => copyEffect(effect) },
        own.includes(effect) && { label: "Delete", icon: <Trash2 />, danger: true, run: () => removeEffect(effect) },
      ])}
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={playing === effect.id}
        onClick={() => onChange({ mode: "effect", custom: effect.id })}
        className="scene"
      >
        <span aria-hidden="true" className="scene-art" style={{ background: artOf(effect) }}>
          {playing === effect.id && <Bars />}
        </span>
        <span className="line-clamp-2">{effect.name}</span>
      </button>
      <button type="button" aria-label={`${action} ${effect.name}`} title={action} onClick={() => setEditing(start)} className="icon-button">
        <Pencil />
      </button>
    </li>
  );

  const ours = (effect: CustomEffect) =>
    card(effect, "Make your own version of", { ...effect, id: "", name: `My ${effect.name.toLowerCase()}` });

  function paste(text: string) {
    let effect: CustomEffect | undefined;
    try {
      effect = readEffect(JSON.parse(text));
    } catch {}
    if (!effect) return toast("That text is not a Glowdesk effect");
    storeOwn([{ ...effect, id: crypto.randomUUID() }, ...own]);
    setPasting(false);
    toast(`Added ${effect.name}`);
  }

  return (
    <>
      <EffectScreen effect={shown ?? findCustom(playing, light.modes)} light={light} playing={isOn(light) && (shown ? shown.id === playing : !!playing)} />
      <div className="custom-list">
      <div className="custom-bar">
        <button type="button" className="primary" onClick={() => setEditing(BLANK)}>
          <Plus aria-hidden="true" />
          Make an effect
        </button>
        <button type="button" className="ghost" aria-expanded={pasting} onClick={() => setPasting(!pasting)}>
          <ClipboardPaste aria-hidden="true" />
          Paste an effect
        </button>
        <span className="flex-1" />
        <button type="button" className="icon-button" aria-label="Help with effects" title="Help with effects" onClick={() => setHelping(true)}>
          <CircleHelp />
        </button>
      </div>
      {pasting && (
        <textarea
          autoFocus
          className="field"
          rows={3}
          aria-label="Text of the effect"
          placeholder="Paste the text of a copied effect here"
          onPaste={(event) => {
            event.preventDefault();
            paste(event.clipboardData.getData("text"));
          }}
          onChange={() => {}}
          value=""
        />
      )}
      <div className="custom-groups" onPointerLeave={() => setShown(null)} onBlur={() => setShown(null)}>
        {groups.map(({ name, icon: Icon, effects }) => (
          <section key={name} aria-label={name}>
            {groups.length > 1 && (
              <h3 className="grid-title">
                <Icon aria-hidden="true" />
                {name}
              </h3>
            )}
            <ul className="scene-grid custom-grid">
              {effects.map((effect) => (own.includes(effect) ? card(effect, "Edit", effect) : ours(effect)))}
            </ul>
          </section>
        ))}
      </div>
      {!group && <Checked light={light} />}
      </div>
      {editing && (
        <EffectEditor effect={editing} light={light} live={isOn(light)} onPreview={onChange} onClose={() => setEditing(null)} />
      )}
      {helping && <Help topic="effects" onClose={() => setHelping(false)} />}
    </>
  );
}

function Checked({ light }: { light: Light }) {
  const { abilities, checking } = light;
  const rate = abilities && Math.round(1000 / abilities.interval);
  return (
    <p className="hint checked" role="status">
      {checking
        ? "Checking how fast this light can change. It takes about a second."
        : abilities
          ? `Checked: ${rate} changes a second${abilities.fades ? ", and it fades between them by itself" : ""}.`
          : "Not checked yet. Glowdesk does it when the light is on."}
      {!checking && isOn(light) && (
        <button type="button" className="link" onClick={() => check(light.id, true)}>
          <RefreshCw aria-hidden="true" />
          Check again
        </button>
      )}
    </p>
  );
}
