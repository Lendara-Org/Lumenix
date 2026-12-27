import "@fontsource-variable/figtree/index.css";
import "@fontsource/unbounded/latin-900.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

// X only sends people back to 127.0.0.1, and a session is tied to one address.
if (window.location.hostname === "localhost") {
  window.location.replace(window.location.href.replace("localhost", "127.0.0.1"));
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
