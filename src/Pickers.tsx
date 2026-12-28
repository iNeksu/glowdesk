import { namedScenes } from "./actions.ts";
import { useOwn } from "./custom.ts";
import { GALLERY } from "./gallery.ts";
import { useLights } from "./lights.ts";
import { useScenes } from "./scenes.ts";
import { ACTIONS, COLORS, LEVELS, type Action } from "./settings.ts";

const Options = ({ kind, items }: { kind: string; items: { id: string; name: string }[] }) =>
  items.map(({ id, name }) => (
    <option key={id} value={`${kind}:${id}`}>
      {name}
    </option>
  ));

type ActionProps<T> = { label: string; value: T; back?: boolean; onChange: (value: T) => void };
/** With `back` it also offers to undo what a rule did. */
export function ActionPicker<T extends Action | "back">({ label, value, back, onChange }: ActionProps<T>) {
  useScenes();
  const scenes = namedScenes();
  // Lists only suit the strip they were made for.
  const effects = [...useOwn(), ...GALLERY].filter(({ kind }) => kind !== "list");
  const [kind, id] = value.split(":");
  const gone = (kind === "scene" && !scenes.some((scene) => scene.id === id)) || (kind === "effect" && !effects.some((effect) => effect.id === id));
  return (
    <select aria-label={label} className="field" value={value} onChange={(event) => onChange(event.target.value as T)}>
      {gone && <option value={value}>Deleted {kind}</option>}
      {(back || value === "back") && <option value="back">Bring them back</option>}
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

type LightProps = { label: string; value: string; lit?: boolean; disabled?: boolean; onChange: (value: string) => void };
export function LightPicker({ label, value, lit, disabled, onChange }: LightProps) {
  const lights = useLights();
  return (
    <select aria-label={label} className="field" value={value} disabled={disabled} onChange={({ target }) => onChange(target.value)}>
      <option value="all">All lights</option>
      {lit && <option value="lit">Lights that are on</option>}
      {value !== "all" && value !== "lit" && !lights.some(({ id }) => id === value) && <option value={value}>Removed light</option>}
      {lights.map(({ id, name }) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  );
}
