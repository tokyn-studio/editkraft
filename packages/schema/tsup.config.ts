import { defineConfig } from "tsup";

export default defineConfig({
  // `rich-html` zusätzlich als eigener, Zod-freier Einstieg
  // (`@editkraft/schema/rich-html`): die Git-Bridge der Kundenseite braucht nur
  // den Validator und soll dafür nicht den ganzen Contract samt Zod laden.
  entry: { index: "src/index.ts", "rich-html": "src/rich-html.ts" },
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
});
