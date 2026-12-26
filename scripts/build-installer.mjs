// Builds release/GlowdeskSetup.exe. It is the program itself: under this name it installs itself,
// see src-tauri/src/setup.rs. It needs only WebView2, which comes with Windows 11.
import { execSync } from "node:child_process";
import { copyFileSync, mkdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const [built, folder, installer] = ["src-tauri/target/release/glowdesk.exe", "release/", "release/GlowdeskSetup.exe"].map((path) =>
  fileURLToPath(new URL(path, root)),
);
execSync("npx tauri build --no-bundle", { cwd: fileURLToPath(root), stdio: "inherit" });
mkdirSync(folder, { recursive: true });
copyFileSync(built, installer);
console.log(`\n  ${installer} (${(statSync(installer).size / 1048576).toFixed(1)} MB)\n`);
