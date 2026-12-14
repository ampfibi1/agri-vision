#!/usr/bin/env node
/**
 * Agri-Vision local development runner.
 * Starts the Express backend server and Vite frontend dev server concurrently:
 *   npm run dev
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const CLIENT_DIR = path.join(ROOT, 'client');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

function log(prefix, data) {
  const text = String(data).trim();
  if (text) {
    process.stdout.write(`[${prefix}] ${text}\n`);
  }
}

function run(label, cwd, env = {}) {
  const child = spawn(npmCmd, ['run', 'dev'], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: isWin
  });

  child.stdout.on('data', (d) => log(label, d));
  child.stderr.on('data', (d) => log(label, d));
  return child;
}

const children = [
  run('server', SERVER_DIR, { PORT: process.env.PORT || '3001' }),
  run('client', CLIENT_DIR)
];

function shutdown() {
  process.stdout.write('\n[Agri-Vision] Shutting down dev servers...\n');
  for (const child of children) {
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

for (const child of children) {
  child.on('exit', (code, signal) => {
    if (code !== 0 && code !== null) {
      process.stdout.write(
        `[Agri-Vision] A dev process exited with code ${code} (signal ${signal})\n`
      );
    }
  });
}
