import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ConnectionGate } from "./components/OfflineAccess";
import { LanguageProvider } from "./language";
import "./styles.css";

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {
    console.warn("Offline guides could not be saved on this device.");
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <LanguageProvider><ConnectionGate><App /></ConnectionGate></LanguageProvider>
  </React.StrictMode>,
);
