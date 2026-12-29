export class PythonRuntime {
  constructor(onState) { this.onState = onState; this.pending = new Map(); this.nextId = 0; this.start(); }
  start() {
    this.onState('loading');
    this.worker = new Worker('/python-worker.js');
    this.worker.onmessage = ({ data }) => {
      if (data.type === 'ready') { this.version = data.version; this.onState('ready'); return; }
      if (data.type === 'boot-error') { this.onState('failed'); this.failAll(new Error(data.error)); return; }
      const task = this.pending.get(data.id);
      if (!task) return;
      if (data.type === 'output') { task.output?.(data); return; }
      clearTimeout(task.timer);
      this.pending.delete(data.id);
      if (data.type === 'error') task.reject(new Error(data.error));
      else task.resolve(data.result);
    };
    this.worker.onerror = (e) => { this.onState('failed'); this.failAll(new Error(e.message || 'Python worker failed to load.')); };
  }
  request(type, payload, output) {
    return new Promise((resolve, reject) => {
      const id = ++this.nextId;
      const timer = setTimeout(() => this.stop('Execution stopped after 12 seconds. Check for an infinite loop.'), 12000);
      this.pending.set(id, { resolve, reject, output, timer });
      this.worker.postMessage({ id, type, ...payload });
    });
  }
  failAll(error) { for (const task of this.pending.values()) { clearTimeout(task.timer); task.reject(error); } this.pending.clear(); }
  stop(reason = 'Execution stopped by you.') { this.worker.terminate(); this.failAll(new Error(reason)); this.start(); }
  destroy() { this.worker.terminate(); this.failAll(new Error('Workspace closed.')); }
}
