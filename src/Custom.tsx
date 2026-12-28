import { Bookmark, CircleHelp, ClipboardPaste, Droplet, Link2, Pencil, Play, Plus, Rainbow, RefreshCw, Search, Star, StarOff, Trash2, Waves } from "lucide-react";
import { useState } from "react";
import EffectArt from "./EffectArt.tsx";
import EffectScreen from "./EffectScreen.tsx";
import EffectEditor, { copyEffect, removeEffect } from "./EffectEditor.tsx";
import Help from "./Help.tsx";
import ImportEffect from "./ImportEffect.tsx";
import { menuOf } from "./Menu.tsx";
import { findCustom, toggleFavorite, useFavorites, useOwn } from "./custom.ts";
import { newMotion, type CustomEffect } from "./engine.ts";
import { GALLERY, runsAlong } from "./gallery.ts";
import { check, type Light, type Look } from "./lights.ts";
import { readShared } from "./share.ts";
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
  const favorites = useFavorites();
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<CustomEffect>();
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
  const starred = ({ id }: CustomEffect) => favorites.includes(id);
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const groups = [
    { name: "Favorites", icon: Star, effects: [...own.filter(suits), ...gallery].filter(starred) },
    { name: "Yours", icon: Bookmark, effects: own.filter((effect) => suits(effect) && !starred(effect)) },
    { name: "Rainbows", icon: Rainbow, effects: gallery.filter((effect) => rainbow(effect) && !starred(effect)) },
    { name: "Several colors at once", icon: Waves, effects: gallery.filter((effect) => moving(effect) && !rainbow(effect) && !starred(effect)) },
    { name: "One color at a time", icon: Droplet, effects: gallery.filter((effect) => !moving(effect) && !starred(effect)) },
  ]
    .map((group) => ({ ...group, effects: group.effects.filter(({ name }) => words.every((word) => name.toLowerCase().includes(word))) }))
    .filter(({ effects }) => effects.length);

  const card = (effect: CustomEffect, action: string, start: CustomEffect) => (
    <li
      key={effect.id}
      className="saved"
      onPointerEnter={() => setShown(effect)}
      onFocus={() => setShown(effect)}
      onContextMenu={menuOf(effect.name, () => [
        { label: "Play", icon: <Play />, disabled, run: () => onChange({ mode: "effect", custom: effect.id }) },
        { label: own.includes(effect) ? "Edit" : "Make my own version", icon: <Pencil />, run: () => setEditing(start) },
        { label: starred(effect) ? "Remove from favorites" : "Add to favorites", icon: starred(effect) ? <StarOff /> : <Star />, run: () => toggleFavorite(effect.id) },
        { label: "Copy a link to share", icon: <Link2 />, run: () => copyEffect(effect) },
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
        <span aria-hidden="true" className="scene-art">
          <EffectArt effect={effect} along={moving(effect)} />
          {playing === effect.id && <Bars />}
        </span>
        <span className="line-clamp-2">{effect.name}</span>
      </button>
      <button type="button" aria-label={`${action} ${effect.name}`} title={action} onClick={() => setEditing(start)} className="icon-button">
        <Pencil />
      </button>
      <button
        type="button"
        aria-label={`Favorite ${effect.name}`}
        aria-pressed={starred(effect)}
        title={starred(effect) ? "Remove from favorites" : "Add to favorites"}
        onClick={() => toggleFavorite(effect.id)}
        className="icon-button star"
      >
        <Star />
      </button>
    </li>
  );

  const ours = (effect: CustomEffect) =>
    card(effect, "Make your own version of", { ...effect, id: "", name: `My ${effect.name.toLowerCase()}` });

  async function paste(text: string) {
    const effect = await readShared(text);
    if (!effect) return toast("That is not a link or text of a Glowdesk effect");
    setPasting(false);
    setFound(effect);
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
          aria-label="Link to the effect"
          placeholder="Paste a link to an effect here"
          onPaste={(event) => {
            event.preventDefault();
            paste(event.clipboardData.getData("text"));
          }}
          onChange={() => {}}
          value=""
        />
      )}
      <label className="search">
        <Search aria-hidden="true" />
        <input
          type="search"
          aria-label="Search effects"
          placeholder={`Search ${own.filter(suits).length + gallery.length} effects`}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>
      {!groups.length && <p className="hint nothing">No effect is called that.</p>}
      <div className="custom-groups" onPointerLeave={() => setShown(null)} onBlur={() => setShown(null)}>
        {groups.map(({ name, icon: Icon, effects }) => (
          <section key={name} aria-label={name}>
            {(groups.length > 1 || search) && (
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
      {found && <ImportEffect effect={found} onClose={() => setFound(undefined)} />}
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
