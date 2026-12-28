import { readEffect } from "./custom.ts";
import type { CustomEffect } from "./engine.ts";

/**
 * The page in docs/index.html, which opens Glowdesk with the effect. The effect is in the part after
 * the #, which browsers never send to a server.
 */
const PAGE = "https://ineksu.github.io/glowdesk/#";
/** Matches the page's own link and LINK in setup.rs. */
const LINK = /(?:github\.io\/glowdesk\/#|glowdesk:(?:\/\/)?effect\/)([\w-]+)/;
const MOST_LETTERS = 20_000;
const MOST_BYTES = 100_000;

async function through(bytes: Uint8Array<ArrayBuffer>, change: CompressionStream | DecompressionStream) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of new Blob([bytes]).stream().pipeThrough(change) as unknown as AsyncIterable<Uint8Array>) {
    // A few bytes from a stranger could unpack to fill the memory.
    if ((size += part.length) > MOST_BYTES) throw new Error("too large");
    parts.push(part);
  }
  const all = new Uint8Array(size);
  parts.reduce((at, part) => (all.set(part, at), at + part.length), 0);
  return all;
}

export async function linkTo(effect: CustomEffect) {
  const json = new TextEncoder().encode(JSON.stringify({ ...effect, id: undefined }));
  const packed = await through(json, new CompressionStream("deflate-raw"));
  const letters = btoa(Array.from(packed, (byte) => String.fromCharCode(byte)).join(""));
  return PAGE + letters.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

/** The effect in a link, or in the plain text that earlier versions copied. Checked and with a new id. */
export async function readShared(text: string): Promise<CustomEffect | undefined> {
  try {
    const letters = text.match(LINK)?.[1];
    if (letters && letters.length > MOST_LETTERS) return undefined;
    const json = letters
      ? new TextDecoder().decode(
          await through(
            Uint8Array.from(atob(letters.replaceAll("-", "+").replaceAll("_", "/")), (letter) => letter.charCodeAt(0)),
            new DecompressionStream("deflate-raw"),
          ),
        )
      : text;
    const effect = readEffect(JSON.parse(json));
    return effect && { ...effect, id: crypto.randomUUID() };
  } catch {
    return undefined;
  }
}
