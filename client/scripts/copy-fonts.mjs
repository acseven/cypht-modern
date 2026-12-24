// Copies the UI font for the classic Cypht pages' stylesheet (stable names, no hashes).
import { copyFileSync, mkdirSync } from "node:fs";
const src = "node_modules/@fontsource/source-sans-3/files";
const dst = "../modules/api_json/assets/fonts";
mkdirSync(dst, { recursive: true });
for (const w of ["400", "600"]) copyFileSync(`${src}/source-sans-3-latin-${w}-normal.woff2`, `${dst}/source-sans-3-latin-${w}.woff2`);
console.log("fonts copied");
