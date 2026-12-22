import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      { test: { name: "unit", include: ["test/unit/**/*.test.ts"] } },
      {
        // Runs inside Cloudflare's real runtime (workerd), with real Durable Objects and SQLite.
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.jsonc" },
            miniflare: { bindings: { TURNSTILE_SECRET_KEY: "test-secret", CREATE_PASSCODE: "" } },
          }),
        ],
        test: { name: "room", include: ["test/room/**/*.test.ts"] },
      },
    ],
  },
});
