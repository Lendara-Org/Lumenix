import { build } from "esbuild";
await build({
  entryPoints: ["src/cloud.ts"],
  outfile: "dist/cloud.mjs",
  platform: "node",
  format: "esm",
  target: "node24",
  bundle: true,
  banner: {
    js: "import {createRequire as peepRequire} from 'node:module';const require=peepRequire(import.meta.url);",
  },
});
