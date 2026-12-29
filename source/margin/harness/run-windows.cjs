// Keep filenames out of shell command strings. The terminal owns stdin and Ctrl+C.
const { spawn } = require('node:child_process');
const { join, isAbsolute, delimiter } = require('node:path');
const { existsSync, rmSync } = require('node:fs');
const { createConnection } = require('node:net');
const [language, file, output, pipe] = process.argv.slice(2);
const dirs = (process.env.PATH || '').split(delimiter).map(d => d.replace(/^"|"$/g, ''))
  .filter(dir => isAbsolute(dir) && !/\\Microsoft\\WindowsApps\\?$/i.test(dir));
const tool = (...names) => names.flatMap(name => dirs.map(dir => join(dir, name + '.exe'))).find(existsSync);
const python = tool('python', 'py', 'python3');
const commands = {
  javascript: [process.execPath, file], typescript: [process.execPath, '--experimental-strip-types', file],
  python: [python, ...(/\\py\.exe$/i.test(python) ? ['-3'] : []), '-u', file],
  ruby: [tool('ruby'), file], swift: [tool('swift'), file], java: [tool('java'), file],
  go: [tool('go'), 'run', file], shellscript: [tool('bash'), file],
  rust: [tool('rustc'), file, '-o', output], c: [tool('clang','gcc'), file, '-o', output],
  cpp: [tool('clang++','g++'), '-std=c++20', file, '-o', output]
};
let tail = '';
function run([cmd, ...args]) {
  return new Promise(resolve => {
    if (!cmd) {
      const message = 'No compiler or interpreter found for ' + language + '. Install it on PATH and reopen Margin.';
      console.error(message); tail += message; resolve(1); return;
    }
    const child = spawn(cmd, args, { stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
    for (const stream of ['stdout','stderr']) {
      child[stream].on('data', data => { tail = (tail + data.toString()).slice(-12000); });
      child[stream].pipe(process[stream], { end: false });
    }
    child.once('error', error => { console.error(error.message); resolve(1); });
    child.once('close', code => resolve(code ?? 1));
  });
}
(async () => {
  let status = await run(commands[language]);
  if (!status && ['rust','c','cpp'].includes(language)) {
    try { status = await run([output]); } finally { try { rmSync(output); } catch {} }
  }
  process.exitCode = status;
  const socket = createConnection(pipe, () => socket.end(tail));
  socket.setTimeout(1000, () => socket.destroy());
  socket.on('error', () => socket.destroy());
})();
