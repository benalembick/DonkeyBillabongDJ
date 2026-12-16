import { createRoot } from "react-dom/client";
import { installDeckThemeCss } from "../../ui/deckTheme";
import { App } from "./App";
import "./remote.css";

// Same deck identity colours as the desktop app (A blue, B orange, C green, D purple).
installDeckThemeCss(document.documentElement);
createRoot(document.getElementById("root")!).render(<App />);
