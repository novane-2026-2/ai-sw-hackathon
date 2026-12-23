// The installer must be able to render before a server starts, including on
// Chromium hosts that disallow ES module imports on file: URLs. Keep the same
// sandbox and CSP, and bundle the tiny setup page with no module dependencies.
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { build } from "vite";

await build({
  configFile: false,
  build: {
    emptyOutDir: false,
    lib: { entry: "src/setup/setup.ts", name: "GhostSetup", formats: ["iife"], fileName: () => "setup.js" },
  },
});
const html = (await readFile("setup.html", "utf8"))
  .replace("./src/setup/setup.css", "./setup.css")
  .replace('type="module" src="./src/setup/setup.ts"', 'defer src="./setup.js"');
if (html.includes("./src/")) throw Error("Unresolved setup resource");
await copyFile("src/setup/setup.css", "dist/setup.css");
await writeFile("dist/setup.html", html);
