#!/usr/bin/env node
/**
 * Agri-Vision local development runner.
 *
 * Starts the Express backend server and the Vite frontend dev server
 * concurrently so a farmer or exhibitor can run the whole stack locally
 * with one command:
 *
 *   npm run dev
 *
 * Requirements:
 *   - npm --prefix server install
 *   - npm --prefix client install
 *   - .env file with GEMINI_API_KEY (see .env.example)
 */

import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname || '.');
const SERVER_DIR = resolve(ROOT, 'server');
const CLIENT_DIR = resolve(ROOT, 'client');

function log(prefix, data) {
  const text = String(data).trim();
  if (text) {
    process.stdout.write(`[${prefix}] ${text}\n`);
  }
}

function run(command, cwd, env = {}) {
  const [cmd, ...args] = command.split(/\s+/);
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  child.stdout.on('data', (d) => log(cwd.split('/').pop() || cwd, d));
  child.stderr.on('data', (d) => log(cwd.split('/').pop() || cwd, d));

  return child;
}

const children = [];

// 1. Backend API server (Express on :3001)
children.push(
  run('npm run dev', SERVER_DIR, {
    PORT: process.env.PORT || '3001'
  })
);

// 2. Frontend Vite dev server (on :5173, proxies /api to backend)
children.push(run('npm run dev', CLIENT_DIR));

// Graceful shutdown on SIGINT/SIGTERM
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

// Report if any child exits unexpectedly
for (const child of children) {
  child.on('exit', (code, signal) => {
    if (code !== 0 && code !== null) {
      process.stdout.write(
        `[Agri-Vision] A dev process exited with code ${code} (signal ${signal})\n`
      );
    }
  });
}
