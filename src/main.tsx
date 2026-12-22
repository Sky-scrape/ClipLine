import React from "react";
import ReactDOM from "react-dom/client";
import { getCurrentWindow } from "@tauri-apps/api/window";
import App from "./App";
import { TrayMenuWindow } from "./components/TrayMenuWindow";
import { isTauriEnv } from "./lib/bridge";
import "./index.css";

const params = new URLSearchParams(window.location.search);
let isTrayMenu = params.get("view") === "tray-menu";
if (!isTrayMenu && isTauriEnv()) {
  try {
    isTrayMenu = getCurrentWindow().label === "tray-menu";
  } catch {
    // keep the default view
  }
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  isTrayMenu ? (
    <TrayMenuWindow />
  ) : (
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
);
