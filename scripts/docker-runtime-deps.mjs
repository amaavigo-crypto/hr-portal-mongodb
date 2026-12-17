// Used only by the Docker build. One list decides which packages stay as real files in the image.
//
//   KEEP     = packages the server loads from node_modules at run time (native add-ons, big SDKs, dynamic imports).
//   Everything else the server uses (react, firebase client, jspdf, docx, lucide-react, ...) is bundled INTO dist/server.cjs
//   at build time, so it needs no node_modules and a new dependency is picked up automatically.
//
// If a new package breaks when bundled (usually one that uses native files or require() with a computed name),
// add its name to KEEP and rebuild. Staging deploys first, so you will see it there.
import { execFileSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const KEEP = ["dotenv", "express", "firebase-admin", "mongodb", "mongoose", "nodemailer", "pdfjs-dist"];
// Never bundled and never installed: only used by the development server (the `else` branch in server.ts).
export const DEV_ONLY = ["vite"];

// Run directly (`node scripts/docker-runtime-deps.mjs`): remove every other package from node_modules, keeping the
// versions from package-lock.json for what stays.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  const drop = Object.keys(pkg.dependencies || {}).filter((d) => !KEEP.includes(d));
  const missing = KEEP.filter((k) => !(pkg.dependencies || {})[k]);
  if (missing.length) {
    console.error(`KEEP lists packages that are not in package.json dependencies: ${missing.join(", ")}`);
    process.exit(1);
  }
  if (drop.length) {
    execFileSync("npm", ["uninstall", "--omit=dev", "--no-audit", "--no-fund", ...drop], { stdio: "inherit" });
  }
  // pdfjs-dist can optionally draw pages with a 64 MB native canvas add-on. The app only reads text from PDFs
  // (api/_lib/aiScoring.ts pdfText), which works without it (tested); pdf.js just prints a "Cannot polyfill" warning.
  // If you ever render PDF pages on the server, delete this line.
  rmSync("node_modules/@napi-rs", { recursive: true, force: true });
  console.log(`Runtime packages kept: ${KEEP.join(", ")} (removed ${drop.length} that are bundled or build-only)`);
}
