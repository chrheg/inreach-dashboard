import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";
import cloudflare from "@astrojs/cloudflare";

export default defineConfig({
  adapter: cloudflare({
    imageService: "passthrough",
    sessions: { enabled: false },
  }),
  vite: {
    plugins: [tailwindcss()],
  },
});
