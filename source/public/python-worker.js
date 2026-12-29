/* Python executes in its own worker, never in the native Node.js process. */
importScripts('/python/pyodide.js');
let python;
const ready = (async () => {
  python = await loadPyodide({ indexURL: '/python/' });
  python.runPython(await (await fetch('/analyzer.py')).text());
  self.postMessage({ type: 'ready', version: python.runPython('import sys; sys.version.split()[0]') });
})();
ready.catch(error => self.postMessage({ type: 'boot-error', error: String(error) }));
let queue = Promise.resolve();
self.onmessage = event => {
  queue = queue.then(async () => {
    const { id, type, code, files, filename = 'main.py' } = event.data;
    try {
      await ready;
      if (type === 'analyze') {
        const analyze = python.globals.get('analyze_source');
        const result = JSON.parse(analyze(code));
        analyze.destroy();
        self.postMessage({ id, type, result });
      } else if (type === 'run') {
        python.FS.mkdirTree('/workspace');
        // Fresh virtual directory and Python globals for every run.
        for (const name of python.FS.readdir('/workspace')) if (name !== '.' && name !== '..') {
          try { python.FS.unlink('/workspace/' + name); } catch {}
        }
        for (const [name, value] of Object.entries(files)) {
          if (!/^[^/\\]+$/.test(name) || name === '.' || name === '..') continue;
          python.FS.writeFile('/workspace/' + name, value, { encoding: 'utf8' });
        }
        python.runPython('import os; os.chdir("/workspace")');
        let size = 0;
        const output = (text, stream) => {
          size += text.length;
          if (size > 100000) throw new Error('Output limit reached (100 KB). Check for an endless print loop.');
          self.postMessage({ id, type: 'output', text, stream });
        };
        python.setStdout({ batched: text => output(text, 'stdout') });
        python.setStderr({ batched: text => output(text, 'stderr') });
        python.setStdin({ stdin: () => { throw new Error('Interactive input() is not supported in this workspace yet. Assign a value in your code instead.'); } });
        const namespace = python.toPy({ __name__: '__main__', __file__: filename });
        try { await python.runPythonAsync(code, { globals: namespace, filename }); }
        finally { namespace.destroy(); }
        self.postMessage({ id, type: 'done' });
      }
    } catch (error) {
      let message = error.message || String(error);
      const userFrame = message.indexOf(`  File "${filename}"`);
      if (userFrame >= 0) message = 'Traceback (most recent call last):\n' + message.slice(userFrame);
      self.postMessage({ id, type: 'error', error: message });
    }
  });
};
