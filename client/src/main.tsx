import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createClient, readPageKey } from "./api";
import "./styles.css";

// A good save on Cypht's save page returns to the last page, this one included (see assets/classic.js).
try { sessionStorage.setItem("modern.return", "?page=modern"); } catch { /* storage blocked: the server falls back here anyway */ }

const root = document.getElementById("app");
if (root) {
  try {
    const key = readPageKey();
    const client = createClient({ key });
    createRoot(root).render(<StrictMode><App client={client} pageKey={key} /></StrictMode>);
  } catch {
    root.textContent = "Your session ended. ";
    const a = document.createElement("a");
    a.href = "?page=home";
    a.textContent = "Sign in again";
    root.append(a);
  }
}
