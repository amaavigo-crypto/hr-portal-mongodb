// Used only by the Docker build (npm run build:docker). The normal `npm run build` (used by PM2, CI and local runs) is unchanged.
// Bundles the server into one file, keeping only the packages in KEEP (see docker-runtime-deps.mjs) as outside files.
import { build } from "esbuild";
import { DEV_ONLY, KEEP } from "./scripts/docker-runtime-deps.mjs";

await build({
  entryPoints: ["server.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  external: [...KEEP, ...DEV_ONLY],
  outfile: "dist/server.cjs",
  logLevel: "warning",
});
console.log("Bundled dist/server.cjs");
