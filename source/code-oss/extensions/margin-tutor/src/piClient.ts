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

interface HarnessEvent {
	id?: string; type: string; text?: string; message?: string; subscription?: boolean;
	models?: { id: string; name: string }[];
	event?: { url?: string; instructions?: string; message?: string };
}
interface Pending { resolve: (text: string) => void; reject: (error: Error) => void; delta?: (text: string) => void; cleanup: () => void }

/** An isolated Pi SDK process that uses Pi's own OAuth credential storage. */
export class PiClient implements vscode.Disposable {
	ready = false;
	subscription = false;
	models: { id: string; name: string }[] = [];
	message = vscode.l10n.t('Starting Pi…');
	loginPrompt = '';
	loggingIn = false;
	private process?: ChildProcessWithoutNullStreams;
	private pending = new Map<string, Pending>();
	private changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private disposed = false;

	constructor(readonly resources: string, private readonly storage: string) { }
	get node(): string { return join(this.resources, 'Runtime', 'node'); }

	start(): void {
		if (this.process || this.disposed) { return; }
		mkdirSync(this.storage, { recursive: true });
		const child = spawn(this.node, [join(this.resources, 'Harness', 'bridge.mjs')], {
			cwd: this.storage, env: { ...process.env, MARGIN_DATA_DIR: this.storage }, stdio: ['pipe', 'pipe', 'pipe']
		});
		this.process = child;
		this.ready = false;
		this.message = vscode.l10n.t('Starting Pi…');
		const reader = createInterface({ input: child.stdout });
		reader.on('line', line => {
			if (this.process !== child || line.length > 1_000_000) { return; }
			try { this.receive(JSON.parse(line) as HarnessEvent); } catch { /* Non-protocol output is not shown as a reply. */ }
		});
		child.stderr.on('data', () => { /* Drain diagnostics; never expose authentication URLs or tokens in the UI. */ });
		child.on('error', error => { if (this.process === child) { this.fail(vscode.l10n.t('Pi could not start: {0}', error.message)); } });
		child.on('close', () => {
			reader.close();
			if (this.process === child) { this.process = undefined; this.fail(vscode.l10n.t('Pi stopped. Reconnect in Tutor Settings.')); }
		});
		this.changed.fire();
	}

	private receive(event: HarnessEvent): void {
		if (event.type === 'status') {
			this.ready = true; this.subscription = event.subscription === true;
			this.models = Array.isArray(event.models) ? event.models : [];
			this.message = this.subscription ? vscode.l10n.t('Codex subscription connected') : vscode.l10n.t('Sign in with ChatGPT');
			this.changed.fire();
		} else if (event.type === 'delta' && event.id) {
			this.pending.get(event.id)?.delta?.(event.text || '');
		} else if ((event.type === 'done' || event.type === 'error') && event.id) {
			const pending = this.pending.get(event.id);
			if (event.type === 'error' && pending && /invalid_refresh_token|invalid_grant|refresh_token_reused|token_expired|(?:token refresh|OAuth refresh).*401/i.test(event.message || '')) {
				// A stored login can be expired. Stop automatic retries and keep local teaching available.
				this.subscription = false;
				this.message = vscode.l10n.t('Sign in again in Tutor Settings to resume Codex reviews. Local hints still work.');
				for (const request of this.pending.values()) { request.cleanup(); request.reject(new Error(this.message)); }
				this.pending.clear(); this.changed.fire(); return;
			}
			if (pending) {
				this.pending.delete(event.id); pending.cleanup();
				if (event.type === 'done') { pending.resolve(event.text || ''); } else { pending.reject(new Error(event.message || vscode.l10n.t('Pi request failed.'))); }
			} else if (event.id === 'login' && event.type === 'error') {
				this.loggingIn = false; this.message = event.message || vscode.l10n.t('Sign-in failed.'); this.changed.fire();
			}
		} else if (event.type === 'auth_event') {
			const raw = event.event?.url;
			if (raw) {
				const url = vscode.Uri.parse(raw);
				if (url.scheme === 'https' && url.authority === 'auth.openai.com') { void vscode.env.openExternal(url); }
			}
			this.message = event.event?.instructions || event.event?.message || vscode.l10n.t('Finish sign-in in your browser.'); this.changed.fire();
		} else if (event.type === 'auth_prompt') {
			this.loginPrompt = event.message || vscode.l10n.t('Paste the redirect URL from your browser.'); this.changed.fire();
		} else if (event.type === 'login_complete') {
			this.loggingIn = false; this.loginPrompt = ''; this.changed.fire();
		}
	}

	private write(message: object): void {
		if (!this.process?.stdin.writable) { throw new Error(vscode.l10n.t('Pi is not connected.')); }
		this.process.stdin.write(JSON.stringify(message) + '\n');
	}

	prompt(context: object, signal: AbortSignal, delta?: (text: string) => void): Promise<string> {
		if (!this.ready || !this.subscription) { return Promise.reject(new Error(this.message)); }
		if (signal.aborted) { return Promise.reject(new Error('cancelled')); }
		const id = randomUUID();
		return new Promise((resolve, reject) => {
			const abort = () => {
				const pending = this.pending.get(id); this.pending.delete(id); pending?.cleanup();
				try { this.write({ type: 'abort', target: id }); } catch { /* Already disconnected. */ }
				reject(new Error('cancelled'));
			};
			const timer = setTimeout(() => { abort(); }, 125_000);
			const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
			this.pending.set(id, { resolve, reject, delta, cleanup });
			signal.addEventListener('abort', abort, { once: true });
			try { this.write({ ...context, id, type: 'prompt' }); }
			catch (error) { this.pending.delete(id); cleanup(); reject(error); }
		});
	}

	login(): void { this.loggingIn = true; this.loginPrompt = ''; this.message = vscode.l10n.t('Opening ChatGPT sign-in…'); this.write({ id: 'login', type: 'login' }); this.changed.fire(); }
	submitLogin(value: string): void { this.write({ type: 'auth_response', value }); this.loginPrompt = ''; this.changed.fire(); }
	cancelLogin(): void { this.write({ type: 'cancel_login' }); this.loggingIn = false; this.loginPrompt = ''; this.changed.fire(); }
	private fail(message: string): void {
		this.ready = false; this.subscription = false; this.message = message;
		for (const pending of this.pending.values()) { pending.cleanup(); pending.reject(new Error(message)); }
		this.pending.clear(); this.changed.fire();
	}
	reconnect(): void { const previous = this.process; this.process = undefined; previous?.stdin.end(); previous?.kill(); this.fail(vscode.l10n.t('Reconnecting Pi…')); this.start(); }
	dispose(): void { this.disposed = true; const child = this.process; this.process = undefined; child?.stdin.end(); child?.kill(); this.fail(vscode.l10n.t('Tutor closed.')); this.changed.dispose(); }
}
