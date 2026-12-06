import { defineConfig } from "astro/config";

// Static site, no client framework (docs/specs/landing.md L23). `site` becomes the domain in #154.
export default defineConfig({
  output: "static",
  trailingSlash: "never",
  build: { format: "file" },
});
