import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { providerEnv, providerLaunch } from './providerPlatform';
import { locate } from './localProviders';

const flows = new Map([
	['claude', { binary: 'claude', login: ['auth', 'login', '--claudeai'], status: ['auth', 'status', '--json'] }],
	['antigravity', { binary: 'agy', login: ['login'], status: ['login', '--status'] }],
	['copilot', { binary: 'copilot', login: ['login'], status: undefined }]
]);

// The installed CLI owns the browser, callback and credentials. Never forward its login output.
async function run(node: string, binary: string, args: string[], signal: AbortSignal, check: boolean): Promise<boolean> {
	const file = await locate(binary);
	if (!file || signal.aborted) { return false; }
	return new Promise(resolve => {
		const json = check && binary === 'claude';
		const launch = providerLaunch(file, args, node);
		const child = spawn(launch.shellPath, launch.shellArgs, {
			cwd: homedir(), signal, timeout: check ? 10_000 : 300_000,
			stdio: ['ignore', json ? 'pipe' : 'ignore', 'ignore'],
			windowsHide: true, env: providerEnv()
		});
		let output = '';
		child.stdout?.on('data', chunk => { if (output.length < 16384) { output += chunk; } });
		child.once('error', () => resolve(false));
		child.once('close', code => {
			if (code !== 0 || signal.aborted) { resolve(false); return; }
			try { resolve(!json || JSON.parse(output).loggedIn === true); } catch { resolve(false); }
		});
	});
}

export class ProviderLogin implements vscode.Disposable {
	private readonly pending = new Map<string, AbortController>();
	private readonly linked = new Set<string>();
	private readonly errors = new Map<string, string>();
	private readonly lifetime = new AbortController();
	private checking = false;
	private lastCheck = 0;
	private generation = 0;

	constructor(private readonly changed: () => void, private readonly node: string) { }

	state(id: string) {
		return { linked: this.linked.has(id), pending: this.pending.has(id), error: this.errors.get(id) };
	}

	async refresh(force: boolean): Promise<void> {
		if (this.checking || this.lifetime.signal.aborted || (!force && Date.now() - this.lastCheck < 60_000)) { return; }
		this.checking = true;
		this.lastCheck = Date.now();
		const generation = this.generation;
		let changed = false;
		await Promise.all(Array.from(flows, async ([id, flow]) => {
			if (!flow.status || this.pending.has(id)) { return; }
			const linked = await run(this.node, flow.binary, flow.status, this.lifetime.signal, true).catch(() => false);
			if (this.lifetime.signal.aborted || generation !== this.generation || this.pending.has(id)) { return; }
			if (linked !== this.linked.has(id) || (linked && this.errors.has(id))) { changed = true; }
			if (linked) { this.linked.add(id); this.errors.delete(id); } else { this.linked.delete(id); }
		}));
		this.checking = false;
		if (changed && !this.lifetime.signal.aborted) { this.changed(); }
	}

	async ensureClaude(): Promise<boolean> {
		if (await run(this.node, 'claude', ['auth', 'status', '--json'], this.lifetime.signal, true).catch(() => false)) {
			this.linked.add('claude'); this.errors.delete('claude'); this.changed();
			return true;
		}
		if (this.pending.has('claude')) { return false; }
		await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, cancellable: true,
			title: vscode.l10n.t('Finish signing in to Claude Code in your browser…') }, async (_, token) => {
			const cancel = token.onCancellationRequested(() => this.cancel('claude'));
			try { await this.login('claude'); } finally { cancel.dispose(); }
		});
		const error = this.errors.get('claude');
		if (error) { void vscode.window.showErrorMessage(error); }
		return this.linked.has('claude');
	}

	async login(id: string): Promise<void> {
		const flow = flows.get(id);
		if (!flow || this.pending.has(id) || this.lifetime.signal.aborted) { return; }
		const controller = new AbortController();
		this.generation++;
		this.pending.set(id, controller); this.linked.delete(id); this.errors.delete(id); this.changed();
		try {
			const ok = await run(this.node, flow.binary, flow.login, controller.signal, false);
			if (!ok || (flow.status && !await run(this.node, flow.binary, flow.status, controller.signal, true))) { throw new Error(); }
			this.linked.add(id);
		} catch {
			if (!controller.signal.aborted) {
				this.errors.set(id, vscode.l10n.t('Sign-in didn’t finish. Check your browser or update the agent and try again.'));
			}
		} finally {
			this.pending.delete(id);
			if (!this.lifetime.signal.aborted) { this.changed(); }
		}
	}

	cancel(id: string): void { this.pending.get(id)?.abort(); }
	dispose(): void {
		this.lifetime.abort();
		for (const controller of this.pending.values()) { controller.abort(); }
	}
}
