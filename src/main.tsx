import { createRoot } from "react-dom/client";
import { createApp } from "./app/createApp";
import { handleOAuthPopup } from "./providers/browser/browserStreaming";
import { AppRoot } from "./ui/App";
import { installDeckThemeCss } from "./ui/deckTheme";
import "./ui/styles.css";
import "./ui/library/library.css";

// Deck colour identity (blue A / amber B) as CSS variables, from the same definitions the waveform renderer uses.
installDeckThemeCss(document.documentElement);

// A streaming sign-in popup returning to this page only hands back its result.
if (!handleOAuthPopup()) {
  void boot();
}

/**
 * A computer set to "Desktop Remote" does not build the local engine at all: it mounts the remote console, which mirrors
 * a master and sends it commands. Every other mode builds the full local app exactly as before.
 */
async function boot(): Promise<void> {
  const dist = window.dbdjDesktop?.distributed;
  let remote = false;
  if (dist) { try { remote = (await dist.status()).settings.mode === "remote"; } catch { remote = false; } }
  const root = createRoot(document.getElementById("root")!);
  if (remote && dist) {
    const { RemoteAppRoot } = await import("./ui/distributed/RemoteApp");
    root.render(<RemoteAppRoot bridge={dist} />);
    return;
  }
  // The engine graph is created outside React so re-renders, HMR or UI errors
  // can never tear down audio or controller handling.
  const app = createApp();
  (window as unknown as { dbdj: typeof app }).dbdj = app; // devtools access for debugging
  root.render(<AppRoot app={app} />);
}
