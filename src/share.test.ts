import assert from "node:assert/strict";
import { test } from "node:test";

Object.assign(globalThis, {
  localStorage: { getItem: () => null },
  window: { __TAURI_INTERNALS__: { invoke: async () => null } },
});
const { linkTo, readShared } = await import("./share.ts");
const { GALLERY } = await import("./gallery.ts");

test("an effect survives the trip through a link", async () => {
  const lengths = [];
  for (const effect of GALLERY) {
    const link = await linkTo(effect);
    lengths.push(link.length);
    const opened = link.replace(/.*#/, "glowdesk:effect/");
    for (const text of [link, opened, `Look at this: ${link} !`]) {
      const read = await readShared(text);
      assert.deepEqual({ ...read, id: effect.id }, effect);
      assert.notEqual(read!.id, effect.id);
    }
  }
  // Chrome refuses to open a program with a longer link.
  assert.ok(Math.max(...lengths) < 2000, String(Math.max(...lengths)));
});

test("text from earlier versions still works, and nonsense does not", async () => {
  assert.equal((await readShared(JSON.stringify(GALLERY[0])))!.name, GALLERY[0].name);
  const page = "https://ineksu.github.io/glowdesk/#";
  for (const text of ["", "hello", "{}", page, `${page}abc`, `${page}${"A".repeat(30_000)}`]) assert.equal(await readShared(text), undefined);
  const bomb = await linkTo({ ...GALLERY[0], name: "x".repeat(5_000_000) }).catch(() => "");
  assert.equal(await readShared(bomb), undefined);
});
