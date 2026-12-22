import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Publishes /sw.js with the list of files to keep offline, and a version that changes with every build. */
function serviceWorker(): Plugin {
  return {
    name: "service-worker",
    applyToEnvironment: (environment) => environment.name === "client",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const built = Object.keys(bundle).filter((name) => /\.(js|css|woff2)$/.test(name));
        const files = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", ...built.map((n) => `/${n}`)];
        const template = readFileSync("src/client/sw.js", "utf8");
        const version = createHash("sha256")
          .update(template + readFileSync("index.html", "utf8") + readFileSync("public/_headers", "utf8"))
          .update(files.join())
          .digest("hex")
          .slice(0, 12);
        const source = template.replace("__VERSION__", version).replace("__FILES__", JSON.stringify(files));
        this.emitFile({ type: "asset", fileName: "sw.js", source });
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), cloudflare(), serviceWorker()],
  // Inlined fonts would be data: URLs, which the Content-Security-Policy blocks.
  build: { assetsInlineLimit: 0 },
});
