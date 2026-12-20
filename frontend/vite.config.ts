import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const PRODUCTION_API_BASE_URL_KEY = "import.meta.env.VITE_API_BASE_URL";
const SAME_ORIGIN_API_BASE_URL = JSON.stringify("");

const requireSameOriginApiBaseUrl: Plugin = {
  name: "require-same-origin-api-base-url",
  apply: "build",
  configResolved(config) {
    const resolved = config.define?.[PRODUCTION_API_BASE_URL_KEY];
    if (resolved === undefined) {
      throw new Error(
        `Production build blocked: resolved define "${PRODUCTION_API_BASE_URL_KEY}" is missing. ` +
        `It must equal ${SAME_ORIGIN_API_BASE_URL} (same-origin). Absolute URLs are not allowed.`
      );
    }
    if (resolved !== SAME_ORIGIN_API_BASE_URL) {
      throw new Error(
        `Production build blocked: resolved define "${PRODUCTION_API_BASE_URL_KEY}" must equal ` +
        `${SAME_ORIGIN_API_BASE_URL} (same-origin), but got ${JSON.stringify(resolved)}. ` +
        `Absolute URLs are not allowed.`
      );
    }
  }
};

export default defineConfig(({ command }) => ({
  plugins: [react(), tailwindcss(), requireSameOriginApiBaseUrl],
  // The site handler serves CSS but rejects standalone SVGs under /assets/.
  build: { assetsInlineLimit: 2048 },
  // Production: use same-origin API to satisfy CSP.
  ...(command === "build"
    ? { define: { "import.meta.env.VITE_API_BASE_URL": JSON.stringify("") } }
    : {})
}));
