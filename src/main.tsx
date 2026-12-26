import { getCurrentWindow } from "@tauri-apps/api/window";
import "@fontsource-variable/mona-sans/wdth.css";
import "./index.css";
import { blockMenus } from "./Menu.tsx";

// Three windows share this page. Each loads only its own code.
const { label } = getCurrentWindow();
document.documentElement.dataset.window = label;
blockMenus();
if (label === "setup") import("./Setup.tsx");
else if (label === "tray") import("./Tray.tsx");
else import("./start.tsx");
