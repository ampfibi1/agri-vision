#!/usr/bin/env node
/**
 * Secret hygiene check (hand-off spec Section 8, check 5).
 *
 * Fails if a Google API key appears anywhere in tracked source or the built
 * client bundle, or if client code reads any key from the build-time env.
 *   node scripts/check-secrets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'build', '.gradle']);
// Standard Google API keys (AIza...) and the newer Gemini auth keys (AQ....).
const KEY_RE = /AIza[0-9A-Za-z_-]{35}|\bAQ\.[0-9A-Za-z_-]{40,}/g;
const CLIENT_DIRS = ['client/src', 'client/dist', 'client/public', 'client/android/app/src/main/assets'];

const problems = [];

function walk(dir, visit) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else if (entry.isFile() && fs.statSync(full).size < 20 * 1024 * 1024) visit(full);
  }
}

walk(ROOT, (file) => {
  const rel = path.relative(ROOT, file);
  if (/^\.env(\..*)?$/.test(path.basename(rel)) && !rel.endsWith('.env.example')) return; // local secrets file, gitignored
  const text = fs.readFileSync(file, 'latin1');
  const hits = text.match(KEY_RE);
  if (hits) problems.push(`${rel}: contains a Google API key (${hits.length} match)`);
});

for (const dir of CLIENT_DIRS) {
  walk(path.join(ROOT, dir), (file) => {
    const text = fs.readFileSync(file, 'utf8');
    if (/VITE_[A-Z_]*API_KEY|import\.meta\.env\.[A-Z_]*KEY/.test(text)) {
      problems.push(`${path.relative(ROOT, file)}: client code reads an API key from build-time env`);
    }
  });
}

if (problems.length) {
  console.error('Secret hygiene check FAILED:\n' + problems.map((p) => `  - ${p}`).join('\n'));
  process.exit(1);
}
console.log('Secret hygiene check passed: no API keys in source or client bundle; GEMINI_API_KEY is server-only.');
