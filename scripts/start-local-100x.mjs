import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

if (process.argv.includes("--build") || process.env.PASSHIFT_BUILD_FRONTEND === "1") {
  const viteBin = resolve("node_modules/vite/bin/vite.js");
  const built = spawnSync(process.execPath, [viteBin, "build", "--emptyOutDir"], {
    cwd: resolve("frontend"),
    stdio: "inherit",
    env: {
      ...process.env,
      VITE_API_BASE_URL: "",
      VITE_COGNITO_DOMAIN: "",
      VITE_COGNITO_CLIENT_ID: "",
      VITE_COGNITO_GOOGLE_ENABLED: "false",
      VITE_ENABLE_DEMO_CONTROLS: "true"
    }
  });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const outDir = resolve("node_modules/.cache/passshift");
await mkdir(outDir, { recursive: true });
const outfile = resolve(outDir, "local-100x-server.mjs");
await build({
  entryPoints: [resolve("scripts/local-100x-server.ts")],
  bundle: true, platform: "node", format: "esm", target: "node24",
  outfile, logLevel: "warning"
});
await import(pathToFileURL(outfile).href);
