import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
export default defineConfig({
  base: "./",
  build: {
    rollupOptions: {
      input: {
        workspace: fileURLToPath(new URL("index.html", import.meta.url)),
        pet: fileURLToPath(new URL("pet.html", import.meta.url)),
      },
    },
  },
  plugins: [tailwind()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
});
