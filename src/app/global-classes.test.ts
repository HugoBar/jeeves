import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { globalCss } from "./_helpers/css-test-helpers";

const appDir = fileURLToPath(new URL(".", import.meta.url));

// The app's components and helpers, without tests, which may name a class
// that no page renders.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

const source = sourceFiles(appDir)
  .map((path) => readFileSync(path, "utf8"))
  .join("\n");

// A class built in a template, such as `sheet-effect-${tone}`, counts for
// every class its prefix starts.
const templatePrefixes = [...source.matchAll(/([a-z][a-z-]*-)\$\{/g)].map(([, prefix]) => prefix!);

function isUsed(name: string): boolean {
  return new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(source) || templatePrefixes.some((prefix) => name.startsWith(prefix));
}

describe("globals.css", () => {
  it("has no class that no component uses", () => {
    const selectors = globalCss.replace(/\/\*[\s\S]*?\*\//g, "").replace(/{[^{}]*}/g, "");
    const classes = new Set([...selectors.matchAll(/\.([a-z][a-z0-9-]*)/g)].map(([, name]) => name!));
    expect([...classes].filter((name) => !isUsed(name))).toEqual([]);
  });
});
