import { defineConfig, devices } from "@playwright/test";

const phone = { ...devices["Pixel 7"], viewport: { width: 375, height: 667 } };

export default defineConfig({
  testDir: "test/browser",
  fullyParallel: true,
  workers: 2,
  reporter: "list",
  use: { baseURL: "http://localhost:4173", trace: "retain-on-failure" },
  // Tests the real build with its real security headers, not the dev server.
  webServer: { command: "npm run build && npm run preview", url: "http://localhost:4173", timeout: 120_000 },
  projects: [
    { name: "desktop-en", use: { ...devices["Desktop Chrome"], locale: "en-US" } },
    { name: "phone-ar", use: { ...phone, locale: "ar-EG" } },
  ],
});
