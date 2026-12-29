import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const electronBin = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const env = { ...process.env };
// WorkBuddy's host shell sets ELECTRON_RUN_AS_NODE=1; clear it so Electron
// starts as a real desktop app instead of plain Node.
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const child = spawn(electronBin, [root, ...process.argv.slice(2)], {
  cwd: root,
  env,
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
