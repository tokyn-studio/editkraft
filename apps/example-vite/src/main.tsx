import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { EditkraftSourceBridge } from "@editkraft/react/source/client";
import App from "./App";

// Erlaubte Studio-Origin; für lokale Tests per VITE_EDITKRAFT_STUDIO_ORIGIN überschreibbar.
const studioOrigin = import.meta.env.VITE_EDITKRAFT_STUDIO_ORIGIN ?? "https://studio.editkraft.com";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
    <EditkraftSourceBridge studioOrigins={[studioOrigin]} />
  </StrictMode>,
);
