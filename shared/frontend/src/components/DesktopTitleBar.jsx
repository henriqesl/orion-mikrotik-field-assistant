import { getCurrentWindow } from "@tauri-apps/api/window";

import orionMark from "../assets/orion-mark.svg";
import Icon from "./Icon.jsx";
import { isDesktopRuntime } from "../services/runtime.js";

function WindowIcon({ children }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16">
      {children}
    </svg>
  );
}

export default function DesktopTitleBar({ workspace }) {
  if (!isDesktopRuntime()) return null;

  const appWindow = getCurrentWindow();

  async function handleTitleBarMouseDown(event) {
    if (event.button !== 0 || event.target.closest?.("button")) return;

    if (event.detail === 2) {
      await appWindow.toggleMaximize();
      return;
    }

    await appWindow.startDragging();
  }

  return (
    <header
      className="desktop-titlebar"
      data-tauri-drag-region
      onMouseDown={handleTitleBarMouseDown}
    >
      <div className="desktop-titlebar__brand" data-tauri-drag-region>
        {workspace === "radios" ? <Icon name="radio" /> : <img alt="" aria-hidden="true" data-tauri-drag-region src={orionMark} />}
        <span data-tauri-drag-region>{workspace === "radios" ? "ORION Rádios" : "ORION Field"}</span>
      </div>

      <div className="desktop-titlebar__controls">
        <button aria-label="Minimizar" onClick={() => appWindow.minimize()} type="button">
          <WindowIcon><path d="M3 8.5h10" /></WindowIcon>
        </button>
        <button aria-label="Maximizar ou restaurar" onClick={() => appWindow.toggleMaximize()} type="button">
          <WindowIcon><rect height="9" rx="1" width="9" x="3.5" y="3.5" /></WindowIcon>
        </button>
        <button
          aria-label="Fechar"
          className="desktop-titlebar__close"
          onClick={() => appWindow.close()}
          type="button"
        >
          <WindowIcon><path d="m4 4 8 8m0-8-8 8" /></WindowIcon>
        </button>
      </div>
    </header>
  );
}
