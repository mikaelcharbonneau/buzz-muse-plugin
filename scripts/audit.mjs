#!/usr/bin/env node
// Local static audit mirroring `block/buzz-plugins` SPEC.md checks.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "manifest.json");
const pluginPath = path.join(root, "plugin.js");

const failures = [];
const notices = [];

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
if (!manifest.id || !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(manifest.id)) {
  failures.push(`Invalid manifest id: ${manifest.id}`);
}
if (manifest.apiVersion !== 1) failures.push(`Expected apiVersion 1, got ${manifest.apiVersion}`);
if (!manifest.name || !manifest.description) failures.push("manifest.json must include name and description");

const code = fs.readFileSync(pluginPath, "utf8");
const bytes = Buffer.byteLength(code, "utf8");
if (bytes > 3 * 1024 * 1024) failures.push(`plugin.js exceeds 3 MiB (${bytes} bytes)`);

if (/^\s*import\s+/m.test(code)) failures.push("plugin.js must have zero runtime import statements");
if (!/export\s+const\s+inject\s*=/.test(code)) failures.push("plugin.js must export `inject`");
if (!/export\s+(?:async\s+)?function\s+apply\s*\(/.test(code)) failures.push("plugin.js must export `apply`");

// Mirror block/buzz-plugins static audit flags:
if (/\beval\s*\(|\bnew\s+Function\s*\(|set(?:Timeout|Interval)\s*\(\s*["'`]/.test(code)) {
  failures.push("Audit flag `dynamic-code`: avoid eval, new Function, and string timers");
}

const allowedOrigins = new Set(manifest.host?.networkOrigins ?? []);
const urls = code.match(/https?:\/\/[^\s"'`)<>]+/g) ?? [];
for (const u of urls) {
  if (u.startsWith("http://www.w3.org/")) continue;
  try {
    const origin = new URL(u).origin;
    if (!allowedOrigins.has(origin)) {
      failures.push(`Audit flag \`undeclared-origin\`: literal URL ${u} not in manifest.host.networkOrigins`);
    }
  } catch {
    failures.push(`Suspicious URL literal in plugin.js: ${u}`);
  }
}

for (const [i, line] of code.split("\n").entries()) {
  if (line.length > 5000) {
    failures.push(`Line ${i + 1} exceeds 5000 chars (obfuscation check)`);
  }
}

// Verify ESM syntax parses cleanly by dynamic import via data URL.
const dataUrl = `data:text/javascript;base64,${Buffer.from(code, "utf8").toString("base64")}`;
const mod = await import(dataUrl);
if (!Array.isArray(mod.inject) || typeof mod.apply !== "function") {
  failures.push("Dynamic import of plugin.js did not yield { inject: Array, apply: Function }");
}

notices.push(`plugin.js size: ${bytes} bytes`);
notices.push(`exports: inject=[${mod.inject.join(", ")}], apply=${typeof mod.apply}`);

for (const n of notices) console.log("ok:", n);
if (failures.length) {
  for (const f of failures) console.error("FAIL:", f);
  process.exit(1);
}
console.log("ok: all static audit checks passed with zero flags");
