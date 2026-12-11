import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App.jsx";
import "./index.css";
import "./tripode.css";

// Nouvelle version (service worker) : rechargement automatique pour ne jamais rester sur une version en cache
if ("serviceWorker" in navigator) {
  let recharge = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!recharge) { recharge = true; window.location.reload(); } });
}
// Caches de l'ancienne appli PPPT (avant l'appli Tripode) : supprimés, les relevés (stockés à part) ne sont pas touchés
if ("caches" in window) caches.keys().then((l) => l.filter((k) => /^pppt-v\d+$/.test(k)).forEach((k) => caches.delete(k))).catch(() => {});

ReactDOM.createRoot(document.getElementById("root")).render(<React.StrictMode><App /></React.StrictMode>);
