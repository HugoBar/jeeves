// The app's CSS, for tests that check its rules: globals.css first, then every
// CSS Module under src/app, so a rule counts wherever it lives.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = fileURLToPath(new URL("..", import.meta.url));

function moduleFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return moduleFiles(path);
    return entry.name.endsWith(".module.css") ? [path] : [];
  });
}

export const globalCss = readFileSync(join(appDir, "globals.css"), "utf8");

export const cssModulePaths = moduleFiles(appDir).sort();

export const allCss = [globalCss, ...cssModulePaths.map((path) => readFileSync(path, "utf8"))].join("\n");

// `allCss` without its @media blocks: what a phone gets.
export const phoneCss = allCss.replace(/@media[^{]*{(?:[^{}]*{[^{}]*})*[^{}]*}/g, "");
