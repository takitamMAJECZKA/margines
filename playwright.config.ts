import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3479";
export default defineConfig({
  testDir: "./e2e",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    viewport: { width: 390, height: 844 },
    locale: "pl-PL",
    timezoneId: "Europe/Warsaw",
  },
  webServer: {
    command: "npm run start -- --hostname 127.0.0.1 --port 3479",
    url: baseURL,
    reuseExistingServer: false,
  },
});
