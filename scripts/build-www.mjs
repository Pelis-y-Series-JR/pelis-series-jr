// Copia la app web a www/ para empaquetarla dentro de la app Android.
import { cpSync, rmSync, mkdirSync } from "node:fs";
rmSync("www", { recursive: true, force: true });
mkdirSync("www");
for (const f of ["index.html", "styles.css", "manifest.webmanifest", "sw.js", "favicon.ico", "js", "icons"]) {
  cpSync(f, `www/${f}`, { recursive: true });
}
console.log("www/ listo");
// Nota: js/vendor/capacitor-core.js se genera con
//   npx esbuild scripts/capacitor-entry.js --bundle --format=esm --minify --outfile=js/vendor/capacitor-core.js
