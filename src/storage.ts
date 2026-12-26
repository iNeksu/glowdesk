import { invoke } from "@tauri-apps/api/core";

// A file, because WebView2 can take minutes to write localStorage to the disk.
const saved: Record<string, unknown> = JSON.parse((await invoke<string | null>("load")) ?? "{}");

/** Falls back to localStorage, where earlier versions kept everything. */
export const load = <T>(key: string, fallback: T): T =>
  (saved[key] as T) ?? JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback;

let timer: ReturnType<typeof setTimeout> | undefined;

/** Writes soon after, so dragging a slider does not write on every step. */
export function save(key: string, value: unknown) {
  saved[key] = value;
  timer ??= setTimeout(() => {
    timer = undefined;
    invoke("save", { json: JSON.stringify(saved) });
  }, 300);
}
