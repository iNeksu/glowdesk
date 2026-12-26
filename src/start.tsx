import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { startBackground } from "./background.ts";
import { start } from "./lights.ts";
import { toast } from "./ui.tsx";

// Above all, a failed save must not go unnoticed.
window.addEventListener("unhandledrejection", ({ reason }) => toast(String(reason)));
start();
startBackground();
createRoot(document.getElementById("root")!).render(<App />);
