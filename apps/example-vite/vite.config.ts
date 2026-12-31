import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { editkraftSource } from "@editkraft/react/source/vite";

// Git-Modus-Fixture: `editkraftSource()` annotiert JSX nur auf Preview-Builds
// (Vercel/Netlify) oder mit EDITKRAFT_SOURCE=1 – sonst ist das Plugin wirkungslos.
export default defineConfig({
  plugins: [editkraftSource(), react()],
  build: { sourcemap: true },
});
