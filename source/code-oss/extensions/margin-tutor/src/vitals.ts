import { execFile } from 'child_process';
import { join } from 'node:path';
import * as os from 'os';
import * as vscode from 'vscode';

/** What the top bar's activity meters show. Shares run from 0 to 1; memory is in bytes. */
export interface Vitals { cpu?: number; cores: number; gpu?: number; memoryUsed?: number; memoryTotal: number }

function read(file: string, args: string[]): Promise<string> {
	return new Promise(resolve => execFile(file, args, { windowsHide: true, timeout: 2500, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve(error ? '' : stdout)));
}

function cpuTimes(): { idle: number; total: number } {
	let idle = 0, total = 0;
	for (const cpu of os.cpus()) {
		idle += cpu.times.idle;
		total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
	}
	return { idle, total };
}

/** Memory in use the way Activity Monitor counts it: active, wired and compressed pages. */
async function memoryUsed(): Promise<number | undefined> {
	if (process.platform !== 'darwin') { return os.totalmem() - os.freemem(); }
	const text = await read('/usr/bin/vm_stat', []);
	const page = Number(/page size of (?<size>\d+) bytes/.exec(text)?.groups?.size);
	const pages = (name: string) => Number(new RegExp(`${name}:\\s+(?<count>\\d+)`).exec(text)?.groups?.count);
	const used = (pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')) * page;
	return Number.isFinite(used) ? used : undefined;
}

/** The busiest graphics device, read from the system registry. Needs no admin rights. */
async function gpu(extension: string): Promise<number | undefined> {
	if (process.platform === 'win32') {
		const value = (await read(join(extension, '../../../Margo/Runtime/MarginDesktop.exe'), ['gpu'])).trim();
		return value && Number.isFinite(Number(value)) ? Math.min(1, Math.max(0, Number(value) / 100)) : undefined;
	}
	if (process.platform !== 'darwin') { return undefined; }
	const text = await read('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator']);
	const values = [...text.matchAll(/"Device Utilization %"=(?<percent>\d+)/g)].map(match => Number(match.groups?.percent));
	return values.length ? Math.max(...values) / 100 : undefined;
}

/** Samples the machine every three seconds, or every twelve while the window is in the background, and hands each reading to `send`. */
export function startVitals(send: (vitals: Vitals) => void, extension: string): vscode.Disposable {
	let last = cpuTimes();
	const cores = os.cpus().length;
	let busy = false;
	let tick = 0;
	const sample = async () => {
		if (busy || (!vscode.window.state.focused && tick++ % 4)) { return; }
		busy = true;
		try {
			const now = cpuTimes();
			const total = now.total - last.total;
			const cpu = total > 0 ? 1 - (now.idle - last.idle) / total : undefined;
			last = now;
			const [used, graphics] = await Promise.all([memoryUsed(), gpu(extension)]);
			send({ cpu, cores, gpu: graphics, memoryUsed: used, memoryTotal: os.totalmem() });
		} finally {
			busy = false;
		}
	};
	const timer = setInterval(sample, 3000);
	const first = setTimeout(sample, 1200);
	return new vscode.Disposable(() => { clearInterval(timer); clearTimeout(first); });
}
