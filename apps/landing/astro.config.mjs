import { defineConfig } from "astro/config";

// Static site, no client framework (docs/specs/landing.md L23).
export default defineConfig({
  output: "static",
  trailingSlash: "never",
  // The CSS is small: inlined, it no longer blocks the first paint behind extra requests (#153).
  build: { format: "file", inlineStylesheets: "always" },
});
