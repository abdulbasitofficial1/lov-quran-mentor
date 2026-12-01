// @lovable.dev/vite-tanstack-config already includes:
// - tanstackStart, viteReact, tailwindcss, tsConfigPaths, nitro
// - componentTagger (dev-only), VITE env injection, @ path alias
// - React/TanStack dedupe, error logger, and sandbox detection

import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/tanstack/vite";

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts
    server: { entry: "server" },
  },
  vite: {
    plugins: [mcpPlugin()],
  },
});
