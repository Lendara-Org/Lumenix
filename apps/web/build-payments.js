// Explicit local build. Skip the regular .env and dev proxy.
import { build } from "vite";
import react from "@vitejs/plugin-react";

const escrow = process.argv.includes("--escrow");
await build({
  root: import.meta.dirname,
  configFile: false,
  envDir: false,
  plugins: [react()],
  define: {
    "import.meta.env.VITE_TW_LOCAL": JSON.stringify(escrow ? "yes" : ""),
    "import.meta.env.VITE_PAYMENTS": JSON.stringify("demo"),
  },
  build: { outDir: escrow ? "escrow-preview/dist" : "payments-preview/dist" },
});
