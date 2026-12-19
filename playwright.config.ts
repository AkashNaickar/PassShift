import { defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

const configuredUrl = process.env.PASSHIFT_URL;
const chromePath = process.env.CHROME_PATH ?? [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium"
].find(candidate => existsSync(candidate));

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: /.*\.spec\.ts/,
  timeout: 120_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: configuredUrl ?? "http://127.0.0.1:4317",
    headless: true,
    ...(chromePath ? { launchOptions: { executablePath: chromePath } } : {}),
    reducedMotion: "no-preference",
    timezoneId: "Asia/Kolkata",
    locale: "en-IN",
    permissions: ["clipboard-read", "clipboard-write"],
    trace: "off"
  },
  ...(configuredUrl ? {} : {
    webServer: {
      command: "node scripts/start-local-100x.mjs --port 4317 --build",
      url: "http://127.0.0.1:4317/",
      reuseExistingServer: true,
      timeout: 60_000
    }
  })
});
