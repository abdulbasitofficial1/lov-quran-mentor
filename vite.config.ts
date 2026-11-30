// @lovable.dev/vite-tanstack-config already includes the following - do NOT add them manually
// or the app will break with duplicate plugins:
// - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro
// - componentTagger (dev-only), VITE * env injection, @ path alias
// - React/TanStack dedupe, error logger plugins, and sandbox detection

import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/tanstack/vite";

export default defineConfig({
  base: "/low-quran-mentor/",
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts
    // (our SSR error wrapper).
    server: { entry: "server" },
  },
  vite: {
    plugins: [mcpPlugin()],
  },
});
