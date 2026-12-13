import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const serverProc = spawn(npmCmd, ['--prefix', path.join(rootDir, 'server'), 'run', 'dev'], {
  stdio: 'inherit',
  shell: isWin
});

const clientProc = spawn(npmCmd, ['--prefix', path.join(rootDir, 'client'), 'run', 'dev'], {
  stdio: 'inherit',
  shell: isWin
});

function shutdown() {
  serverProc.kill();
  clientProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
