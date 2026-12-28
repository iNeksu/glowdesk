import { useEffect, useRef } from "react";
import EffectArt from "./EffectArt.tsx";
import { getOwn, sameName, storeOwn } from "./custom.ts";
import type { CustomEffect } from "./engine.ts";
import { runsAlong } from "./gallery.ts";
import { toast } from "./ui.tsx";

/** Asks before an effect from someone else is added. */
export default function ImportEffect({ effect, onClose }: { effect: CustomEffect; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const old = sameName(effect.name);
  useEffect(() => dialog.current!.showModal(), []);

  function add(replace?: CustomEffect) {
    const own = getOwn();
    storeOwn(replace ? own.map((one) => (one === replace ? { ...effect, id: replace.id } : one)) : [effect, ...own]);
    toast(replace ? `Replaced ${effect.name}` : `Added ${effect.name}`, () => storeOwn(own));
    dialog.current!.close();
  }

  return (
    <dialog ref={dialog} aria-labelledby="import-title" className="sheet import" onClose={onClose}>
      <h2 id="import-title" className="title">
        {old ? `Replace ${old.name}?` : `Add ${effect.name}?`}
      </h2>
      <ul className="custom-grid">
        <li className="scene-art" aria-hidden="true">
          <EffectArt effect={effect} along={runsAlong(effect)} />
        </li>
      </ul>
      <p>
        {old
          ? "You already have an effect with this name. Replacing it also changes it in your scenes."
          : "Someone shared this effect. It can only set colors, so it is safe to try. You will find it in the Custom tab under Yours."}
      </p>
      <footer className="editor-row">
        <button type="button" className="ghost" onClick={() => dialog.current!.close()}>
          Cancel
        </button>
        <span className="flex-1" />
        {old && (
          <button type="button" className="ghost framed" onClick={() => add()}>
            Keep both
          </button>
        )}
        <button type="button" autoFocus className="primary" onClick={() => add(old)}>
          {old ? "Replace" : "Add effect"}
        </button>
      </footer>
    </dialog>
  );
}
