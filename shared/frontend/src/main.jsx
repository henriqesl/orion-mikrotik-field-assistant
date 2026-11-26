import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/manrope";

import App from "./App.jsx";
import workspace from "@workspace";
import DesktopTitleBar from "./components/DesktopTitleBar.jsx";
import { isDesktopRuntime } from "./services/runtime.js";
import "./styles.css";

if (isDesktopRuntime()) {
  document.documentElement.classList.add("desktop-runtime");
}

document.title = workspace.title;
document.documentElement.dataset.workspace = workspace.id;

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <DesktopTitleBar workspace={workspace.id} />
    <div className="app-viewport">
      <App workspace={workspace} />
    </div>
  </StrictMode>,
);

