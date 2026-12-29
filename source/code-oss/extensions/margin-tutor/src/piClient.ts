/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createInterface } from 'node:readline';

export interface Limits {
	plan?: string; credits?: string; blocked?: boolean; updatedAt: number;
	windows: { label: string; usedPercent: number; resetsAt?: number; remaining?: number; limit?: number }[];
}
export interface AgentProfile { models?: { id: string; name: string }[]; limits?: Limits }
interface Probe { type: 'codex_usage'; resolve: (profile: AgentProfile) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }

interface PiModel { id: string; name: string; provider: string }
interface HarnessEvent {
	piModels?: PiModel[];
	profile?: AgentProfile; limits?: Limits; issue?: string;
	id?: string; type: string; text?: string; message?: string; subscription?: boolean;
	models?: { id: string; name: string }[];
	event?: { url?: string; instructions?: string; message?: string };
}
interface Pending { otherProvider?: boolean; resolve: (text: string) => void; reject: (error: Error) => void; delta?: (text: string) => void; cleanup: () => void }

/** An isolated Pi SDK process that uses Pi's own OAuth credential storage. */
export class PiClient implements vscode.Disposable {
	piModels: PiModel[] = [];
	ready = false;
	subscription = false;
	models: { id: string; name: string }[] = [];
	message = vscode.l10n.t('Starting tutor…');
	loginPrompt = '';
	loggingIn = false;
	private process?: ChildProcessWithoutNullStreams;
	private startupTimer?: ReturnType<typeof setTimeout>;
	private attempt?: { id: string; timer: ReturnType<typeof setTimeout>; url?: string; opening?: boolean };
	private issue?: 'expired' | 'failed' | 'unavailable';
	private tutorIssue?: 'network' | 'plan' | 'model' | 'other';
	get connection() {
		return { ready: this.ready, subscription: this.subscription, loggingIn: this.loggingIn, prompt: this.loginPrompt,
			message: this.message, canReopen: !!this.attempt?.url && !this.attempt.opening, issue: this.issue, tutorIssue: this.tutorIssue };
	}
	private readonly probes = new Map<string, Probe>();
	private pending = new Map<string, Pending>();
	private changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private disposed = false;

	constructor(readonly resources: string, private readonly storage: string) { }
	get node(): string { return join(this.resources, 'Runtime', process.platform === 'win32' ? 'node.exe' : 'node'); }

	clearModelIssue(): void {
		if (this.tutorIssue !== 'model') { return; }
		this.tutorIssue = undefined;
		this.changed.fire();
	}

	start(): void {
		if (this.process || this.disposed) { return; }
		mkdirSync(this.storage, { recursive: true });
		const child = spawn(this.node, [join(this.resources, 'Harness', 'bridge.mjs')], {
			windowsHide: true, cwd: this.storage, env: { ...process.env, MARGIN_DATA_DIR: this.storage }, stdio: ['pipe', 'pipe', 'pipe']
		});
		this.process = child;
		clearTimeout(this.startupTimer);
		this.startupTimer = setTimeout(() => {
			if (this.process === child && !this.ready) {
				// Keep listening so a slow first launch can still recover on its own.
				this.fail(vscode.l10n.t('The tutor is taking too long to start. Reconnect to try again.'));
			}
		}, 15_000);
		child.stdin.on('error', () => { if (this.process === child) { this.fail(vscode.l10n.t('The tutor disconnected. Reconnect to try again.')); } });
		this.ready = false; this.issue = undefined;
		this.message = vscode.l10n.t('Starting tutor…');
		const reader = createInterface({ input: child.stdout });
		reader.on('line', line => {
			if (this.process !== child || line.length > 1_000_000) { return; }
			try { this.receive(JSON.parse(line) as HarnessEvent); } catch { /* Non-protocol output is not shown as a reply. */ }
		});
		child.stderr.on('data', () => { /* Drain diagnostics; never expose authentication URLs or tokens in the UI. */ });
		child.on('error', () => { if (this.process === child) { this.fail(vscode.l10n.t('The tutor couldn’t start. Try reconnecting.')); } });
		child.on('close', () => {
			reader.close();
			if (this.process === child) { this.process = undefined; this.fail(vscode.l10n.t('The tutor stopped. Try reconnecting.')); }
		});
		this.changed.fire();
	}

	private expired(): void {
		// A stored login can be expired. Stop automatic retries and keep local teaching available.
		this.subscription = false; this.issue = 'expired'; this.tutorIssue = undefined;
		this.message = vscode.l10n.t('Sign in again to resume reviews with Margo. Local hints still work.');
		for (const [id, request] of this.pending) {
			this.pending.delete(id); request.cleanup(); request.reject(new Error(this.message));
		}
		this.changed.fire();
	}

	private receive(event: HarnessEvent): void {
		if (event.id?.startsWith('login-') && event.id !== this.attempt?.id) { return; }
		if (event.id && this.probes.has(event.id)) {
			const probe = this.probes.get(event.id)!;
			this.probes.delete(event.id); clearTimeout(probe.timer);
			if (probe.type === 'codex_usage' && event.issue === 'expired') { this.expired(); }
			if (event.type === 'profile' && event.profile) { probe.resolve(event.profile); }
			else { probe.reject(Object.assign(new Error(event.message || vscode.l10n.t('Usage is unavailable.')), { issue: event.issue })); }
			return;
		}
		if (event.type === 'status') {
			clearTimeout(this.startupTimer);
			if (event.id === this.attempt?.id && this.attempt) { this.clearAttempt(); }
			this.issue = undefined; this.tutorIssue = undefined;
			this.ready = true; this.subscription = event.subscription === true;
			this.piModels = event.piModels ?? [];
			this.models = Array.isArray(event.models) ? event.models : [];
			this.message = this.subscription ? vscode.l10n.t('Codex subscription connected') : vscode.l10n.t('Sign in with ChatGPT');
			this.changed.fire();
		} else if (event.type === 'delta' && event.id) {
			this.pending.get(event.id)?.delta?.(event.text || '');
		} else if ((event.type === 'done' || event.type === 'error') && event.id) {
			const pending = this.pending.get(event.id);
			if (pending?.otherProvider) {
				this.pending.delete(event.id); pending.cleanup();
				if (event.type === 'done') { pending.resolve(event.text || ''); }
				else { pending.reject(new Error(vscode.l10n.t('Pi couldn’t respond. Check your model and provider in Usage.'))); }
				return;
			}
			if (event.type === 'error' && pending && (event.issue === 'expired' || /invalid_refresh_token|invalid_grant|refresh_token_reused|token_expired|\b401\b|unauthorized|authentication (?:required|failed)/i.test(event.message || ''))) {
				this.expired(); return;
			}
			if (pending) {
				this.pending.delete(event.id); pending.cleanup();
				const previous = this.tutorIssue;
				if (event.type === 'done') { this.tutorIssue = undefined; pending.resolve(event.text || ''); }
				else {
					const message = event.message || '';
					this.tutorIssue = /fetch failed|ECONN|ENOTFOUND|timed out|network/i.test(message) ? 'network'
						: /model.*(unavailable|not available|unsupported|not supported|not found)|unsupported model/i.test(message) ? 'model'
						: /quota|usage limit|subscription|rate.?limit|payment|429|403/i.test(message) ? 'plan'
						: 'other';
					const explanation = this.tutorIssue === 'plan' ? vscode.l10n.t('Check your plan in Usage or choose another model for Margo.')
						: this.tutorIssue === 'network' ? vscode.l10n.t('Margo couldn’t reach the selected model. Check your connection and try again.')
						: this.tutorIssue === 'model' ? vscode.l10n.t('Choose another model in Tutor settings.')
						: vscode.l10n.t('Margo couldn’t reply. Try again or reconnect in Tutor settings.');
					pending.reject(new Error(explanation));
				}
				if (previous !== this.tutorIssue) { this.changed.fire(); }
			} else if (this.attempt && event.id === this.attempt.id && event.type === 'error') {
				this.endLogin(vscode.l10n.t('Sign-in didn’t finish. Start again and use the newest browser tab.'));
			}
		} else if (this.attempt && event.id === this.attempt.id) {
			if (event.type === 'auth_event') {
				const raw = event.event?.url;
				if (!raw?.startsWith('https://auth.openai.com/oauth/authorize?') || raw.length > 8192 || !URL.canParse(raw)) {
					this.endLogin(vscode.l10n.t('The sign-in link could not be opened. Try again.'));
					return;
				}
				this.attempt.url = raw;
				this.waitForBrowser();
				void this.openBrowser();
			} else if (event.type === 'auth_prompt') {
				if (!this.attempt.url) { this.waitForBrowser(); }
				this.loginPrompt = vscode.l10n.t('Paste the return URL or authorization code from your browser.');
				this.changed.fire();
			} else if (event.type === 'login_complete') {
				this.loginPrompt = ''; this.message = vscode.l10n.t('Checking the connection…'); this.changed.fire();
			}
		}
	}

	private write(message: object): void {
		if (!this.process?.stdin.writable) { throw new Error(vscode.l10n.t('The tutor is disconnected.')); }
		this.process.stdin.write(JSON.stringify(message) + '\n');
	}

	probe(type: 'codex_usage'): Promise<AgentProfile> {
		if (!this.ready) { return Promise.reject(new Error(this.message)); }
		const id = randomUUID();
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.probes.delete(id);
				try { this.write({ type: 'abort', target: id }); } catch { /* Disconnected. */ }
				reject(new Error(vscode.l10n.t('Checking usage took too long. Try again.')));
			}, 20_000);
			this.probes.set(id, { type, resolve, reject, timer });
			try { this.write({ id, type }); }
			catch (error) { clearTimeout(timer); this.probes.delete(id); reject(error); }
		});
	}

	prompt(context: object, signal: AbortSignal, delta?: (text: string) => void, piProvider?: string): Promise<string> {
		const otherProvider = !!piProvider && piProvider !== 'openai-codex';
		if (!this.ready || (!otherProvider && !this.subscription)) { return Promise.reject(new Error(this.message)); }
		if (signal.aborted) { return Promise.reject(new Error('cancelled')); }
		const id = randomUUID();
		return new Promise((resolve, reject) => {
			const abort = () => {
				const pending = this.pending.get(id); this.pending.delete(id); pending?.cleanup();
				try { this.write({ type: 'abort', target: id }); } catch { /* Already disconnected. */ }
				reject(new Error('cancelled'));
			};
			const timer = setTimeout(() => {
				if (!this.pending.delete(id)) { return; }
				cleanup();
				try { this.write({ type: 'abort', target: id }); } catch { /* Disconnected. */ }
				if (!otherProvider) { this.tutorIssue = 'network'; this.changed.fire(); }
				reject(new Error(vscode.l10n.t('Margo’s reply took too long. Check your connection and try again.')));
			}, 125_000);
			const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
			this.pending.set(id, { otherProvider, resolve, reject, delta, cleanup });
			signal.addEventListener('abort', abort, { once: true });
			try { this.write({ ...context, piProvider, id, type: 'prompt' }); }
			catch (error) { this.pending.delete(id); cleanup(); reject(error); }
		});
	}

	login(): void {
		if (this.attempt || !this.ready || this.subscription) { return; }
		const id = 'login-' + randomUUID();
		// Starting the browser should be quick. Give the user the longer window only once there is a link.
		this.attempt = { id, timer: setTimeout(() => {
			if (this.attempt?.id !== id) { return; }
			try { this.write({ id, type: 'cancel_login' }); } catch { /* Disconnected. */ }
			this.fail(vscode.l10n.t('The tutor didn’t start sign-in. Reconnect to try again.'));
		}, 15_000) };
		this.loggingIn = true; this.issue = undefined; this.loginPrompt = '';
		this.message = vscode.l10n.t('Preparing your sign-in link…');
		try { this.write({ id, type: 'login' }); this.changed.fire(); }
		catch { this.fail(vscode.l10n.t('Reconnect the tutor to sign in.')); }
	}
	private waitForBrowser(): void {
		const attempt = this.attempt;
		if (!attempt) { return; }
		clearTimeout(attempt.timer);
		attempt.timer = setTimeout(() => {
			if (this.attempt === attempt) { this.endLogin(vscode.l10n.t('The sign-in link expired. Try again to get a new one.')); }
		}, 5 * 60_000);
	}
	async openBrowser(): Promise<void> {
		const attempt = this.attempt;
		if (!attempt?.url || attempt.opening) { return; }
		attempt.opening = true;
		this.message = vscode.l10n.t('Finish signing in with ChatGPT in your browser. This window will update automatically.');
		this.changed.fire();
		let opened = false;
		try {
			opened = process.platform === 'darwin' || process.platform === 'win32'
				? await this.openDesktopSignIn(attempt.url)
				: await vscode.env.openExternal(vscode.Uri.parse(attempt.url, true));
		} catch { /* Offer to retry without displaying the URL. */ }
		if (attempt !== this.attempt) { return; }
		attempt.opening = false;
		if (!opened) { this.message = vscode.l10n.t('Your browser didn’t open. Choose Open browser again to retry.'); }
		this.changed.fire();
	}
	private openDesktopSignIn(url: string): Promise<boolean> {
		// The bundled helper validates the callback and opens only this OAuth request in the default browser.
		return new Promise(resolve => {
			const child = spawn(join(this.resources, 'Runtime', process.platform === 'win32' ? 'MarginDesktop.exe' : 'MarginSignIn'), process.platform === 'win32' ? ['signin'] : [], {
				windowsHide: true,
				stdio: ['pipe', 'ignore', 'ignore'], timeout: 10_000
			});
			child.once('error', () => resolve(false));
			child.once('close', code => resolve(code === 0));
			child.stdin.on('error', () => resolve(false));
			child.stdin.end(url);
		});
	}
	submitLogin(value: string): void {
		if (!this.attempt || !this.loginPrompt || !value.trim()) { return; }
		try {
			this.write({ id: this.attempt.id, type: 'auth_response', value: value.trim() });
			this.loginPrompt = ''; this.message = vscode.l10n.t('Checking the connection…'); this.changed.fire();
		} catch { this.fail(vscode.l10n.t('Reconnect the tutor to sign in.')); }
	}
	private clearAttempt(): void {
		clearTimeout(this.attempt?.timer);
		this.attempt = undefined; this.loggingIn = false; this.loginPrompt = '';
	}
	private endLogin(error?: string): void {
		if (!this.attempt) { return; }
		try { this.write({ id: this.attempt.id, type: 'cancel_login' }); } catch { /* Already disconnected. */ }
		this.clearAttempt();
		this.issue = error ? 'failed' : undefined;
		this.message = error || vscode.l10n.t('Sign in with ChatGPT');
		this.changed.fire();
	}
	cancelLogin(): void { this.endLogin(); }
	private fail(message: string): void {
		clearTimeout(this.startupTimer);
		this.clearAttempt(); this.issue = 'unavailable'; this.tutorIssue = undefined;
		this.ready = false; this.subscription = false; this.message = message;
		for (const pending of this.pending.values()) { pending.cleanup(); pending.reject(new Error(message)); }
		this.pending.clear();
		for (const probe of this.probes.values()) { clearTimeout(probe.timer); probe.reject(new Error(message)); }
		this.probes.clear(); this.changed.fire();
	}
	reconnect(): void { const previous = this.process; this.process = undefined; previous?.stdin.end(); previous?.kill(); this.fail(vscode.l10n.t('Reconnecting tutor…')); this.start(); }
	dispose(): void { this.disposed = true; const child = this.process; this.process = undefined; child?.stdin.end(); child?.kill(); this.fail(vscode.l10n.t('Tutor closed.')); this.changed.dispose(); }
}
