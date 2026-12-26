import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** A file and everything it imports, except types. */
function filesOf(name: string, seen = new Set<string>()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  const source = readFileSync(new URL(name, import.meta.url), "utf8");
  for (const [, next] of source.matchAll(/^(?:import|export|\})(?! type\b)[^;]*?"\.\/([^"]+\.tsx?)"/gm)) filesOf(next, seen);
  return seen;
}

test("the installer does not load saved lights, which it has no access to", () => {
  assert.ok(filesOf("ui.tsx").has("storage.ts"));
  assert.ok(!filesOf("Setup.tsx").has("storage.ts"));
  assert.ok(!filesOf("Menu.tsx").has("storage.ts"));
});
