/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { ClaudeCode } from './claudeCode';
import { AgentProfile, Limits, PiClient } from './piClient';

export type Agent = 'chatgpt' | 'claude';
const secret = 'margin.claude.apiKey';
const catalog = 'margin.claude.models';
const modelKey = 'margin.claude.model';
const selected = 'margin.agent';
const reviews = 'margin.claude.live';
type Issue = 'network' | 'model' | 'plan' | 'other';

function failure(error: unknown): string {
	return error instanceof Error ? error.message : vscode.l10n.t('Couldn’t check the connection. Please try again.');
}
function issue(error: unknown): string {
	return typeof error === 'object' && error && 'issue' in error ? String(error.issue) : 'network';
}

/** Credentials are application secrets. The active tutor and live API opt-in belong to this project. */
export class AgentManager implements vscode.Disposable {
	readonly terminal: ClaudeCode;
	private readonly change = new vscode.EventEmitter<void>();
	readonly onDidChange = this.change.event;
	private readonly listeners: vscode.Disposable[];
	private current: Agent;
	private linked = false;
	private checkingKey = true;
	private invalid = false;
	private problem?: Issue;
	private claudeModels: NonNullable<AgentProfile['models']>;
	private claudeModel?: string;
	private grant?: string;
	private credentialId?: string;
	private get live(): boolean { return !!this.credentialId && this.grant === this.credentialId; }
	private busy = false;
	private disposed = false;
	private readonly loading = new Set<Agent>();
	private readonly limits: Partial<Record<Agent, Limits>> = {};
	private readonly errors: Partial<Record<Agent, string>> = {};
	private readonly version = { claude: 0, chatgpt: 0 };
	private claudeUsageModel?: string;

	constructor(private readonly context: vscode.ExtensionContext, readonly pi: PiClient) {
		this.terminal = new ClaudeCode(pi);
		this.current = context.workspaceState.get(selected) === 'claude' ? 'claude' : 'chatgpt';
		this.grant = context.workspaceState.get<string>(reviews);
		this.claudeModels = context.globalState.get(catalog, []);
		this.claudeModel = context.workspaceState.get(modelKey);
		this.listeners = [
			this.terminal, this.terminal.onDidChange(() => this.change.fire()),
			pi.onDidChange(() => {
				if (!pi.subscription) { this.invalidate('chatgpt'); }
				this.change.fire();
			}),
			pi.onDidReceiveClaudeLimits(limits => {
				this.limits.claude = limits;
				this.claudeUsageModel = this.model;
				this.change.fire();
			}),
			context.secrets.onDidChange(e => { if (e.key === secret && !this.busy) { void this.checkStoredKey(true); } })
		];
		void this.checkStoredKey(false);
	}
	private invalidate(agent: Agent): void {
		this.version[agent]++;
		delete this.limits[agent]; delete this.errors[agent]; this.loading.delete(agent);
		if (agent === 'claude') { this.claudeUsageModel = undefined; }
	}
	// Bind opt-in to this saved connection. A replacement key must never
	// inherit a different account's automatic billing permission.
	private async credential(): Promise<{ id: string; key: string } | undefined> {
		const value = await this.context.secrets.get(secret);
		if (!value) { return undefined; }
		try {
			const item = JSON.parse(value);
			if (typeof item?.id === 'string' && typeof item.key === 'string' && item.key) { return item; }
		} catch { /* Never include the source in an error or a log. */ }
		return undefined;
	}
	private async checkStoredKey(changed: boolean): Promise<void> {
		if (changed) {
			this.invalidate('claude'); this.linked = false; this.invalid = false; this.problem = undefined;
			this.checkingKey = true; this.change.fire();
		}
		const version = this.version.claude;
		try {
			const entry = await this.credential();
			if (this.version.claude !== version || this.disposed) { return; }
			this.credentialId = entry?.id; this.linked = !!entry;
			if (changed) { this.claudeModels = this.context.globalState.get(catalog, []); }
		} catch {
			if (this.version.claude === version) { this.errors.claude = vscode.l10n.t('Unlock your keychain to connect Claude.'); }
		} finally {
			if (this.version.claude === version) { this.checkingKey = false; this.change.fire(); }
		}
	}
	get active(): Agent { return this.current; }
	get name(): string { return this.current === 'claude' ? 'Claude' : 'ChatGPT'; }
	get ready(): boolean { return this.pi.ready && (this.current !== 'claude' || !this.checkingKey); }
	get subscription(): boolean { return this.current === 'claude' ? this.linked && !this.invalid && !!this.claudeModels.length : this.pi.subscription; }
	get automatic(): boolean { return this.current === 'chatgpt' || this.live; }
	get sessionKey(): string { return this.current === 'claude' ? 'session.claude' : 'session'; }
	get models() { return this.current === 'claude' ? this.claudeModels : this.pi.models; }
	get model(): string {
		if (this.current === 'claude') {
			return this.models.find(item => item.id === this.claudeModel)?.id ?? this.models.find(item => /sonnet/i.test(item.id))?.id ?? this.models[0]?.id ?? '';
		}
		const id = vscode.workspace.getConfiguration('margin').get('model', 'gpt-5.6-sol');
		return !this.models.length || this.models.some(item => item.id === id) ? id : this.models.find(item => item.id === 'gpt-5.6-sol')?.id ?? this.models[0].id;
	}
	get connection(): PiClient['connection'] {
		if (this.current === 'chatgpt') { return this.pi.connection; }
		return {
			ready: this.ready, subscription: this.subscription, loggingIn: false, prompt: '', canReopen: false,
			issue: !this.pi.ready && this.pi.connection.issue === 'unavailable' ? 'unavailable' : this.invalid ? 'expired' : undefined,
			tutorIssue: this.problem,
			message: !this.pi.ready ? this.pi.message : this.subscription ? vscode.l10n.t('Claude API connected. Billed separately by Anthropic.')
				: this.errors.claude || vscode.l10n.t('Connect Claude with an Anthropic API key.')
		};
	}
	get state() {
		return {
			active: this.active, terminal: this.terminal.state, ready: this.pi.ready, busy: this.busy, live: this.live,
			chatgpt: { linked: this.pi.subscription, checking: this.loading.has('chatgpt'), limits: this.limits.chatgpt, error: this.errors.chatgpt, connection: this.pi.connection },
			claude: { linked: this.linked, invalid: this.invalid, checking: this.checkingKey || this.loading.has('claude'), limits: this.limits.claude,
				error: this.errors.claude, usageModel: this.claudeUsageModel, problem: this.problem, models: this.claudeModels.length }
		};
	}

	async select(agent: Agent): Promise<void> {
		if (agent === this.current) { return; }
		this.current = agent;
		await this.context.workspaceState.update(selected, agent);
	}
	async chooseModel(model: string): Promise<void> {
		if (!this.models.some(item => item.id === model)) { return; }
		if (this.current === 'claude') {
			this.claudeModel = model; this.problem = undefined;
			await this.context.workspaceState.update(modelKey, model);
		} else { await vscode.workspace.getConfiguration('margin').update('model', model, vscode.ConfigurationTarget.Global); }
	}
	async setLive(live: boolean): Promise<void> {
		const id = this.credentialId;
		if (!id || !this.linked || this.current !== 'claude' || this.live === live) { return; }
		if (live) {
			const allow = vscode.l10n.t('Allow live reviews');
			const result = await vscode.window.showInformationMessage(vscode.l10n.t('Allow automatic Claude API requests in this project?'), {
				modal: true, detail: vscode.l10n.t('Reviews and inline suggestions can send code to Anthropic as you type and incur API charges. Local hints are always free.')
			}, allow);
			if (result !== allow || this.current !== 'claude' || !this.linked || id !== this.credentialId) { return; }
		}
		this.grant = live ? id : undefined; await this.context.workspaceState.update(reviews, this.grant); this.change.fire();
	}
	private async saveModels(profile: AgentProfile): Promise<void> {
		if (!profile.models?.length) { throw new Error(vscode.l10n.t('No Claude models are available for this key.')); }
		this.claudeModels = profile.models;
		await this.context.globalState.update(catalog, profile.models);
	}
	async connectClaude(): Promise<void> {
		if (this.busy || !this.pi.ready) { return; }
		this.busy = true; this.change.fire();
		try {
			const key = (await vscode.window.showInputBox({
				title: vscode.l10n.t('Connect Claude'), prompt: vscode.l10n.t('Anthropic API key · Stored in your keychain. API usage is billed separately.'),
				placeHolder: vscode.l10n.t('Paste your Anthropic API key'), password: true, ignoreFocusOut: true,
				validateInput: value => value.trim() && !/\s/.test(value.trim()) ? undefined : vscode.l10n.t('Enter an API key without spaces.')
			}))?.trim();
			if (!key || this.disposed) { return; }
			this.loading.add('claude'); this.change.fire();
			const profile = await this.pi.probe('claude_models', key);
			if (!profile.models?.length || this.disposed) { return; }
			try {
				const id = randomUUID();
				await this.context.secrets.store(secret, JSON.stringify({ id, key }));
				this.credentialId = id;
				this.invalidate('claude');
				this.grant = undefined; this.linked = true; this.invalid = false; this.problem = undefined; this.checkingKey = false;
				await this.context.workspaceState.update(reviews, undefined);
				await this.saveModels(profile);
			} catch { this.errors.claude = vscode.l10n.t('Couldn’t save this connection. Check your keychain and try again.'); }
		} catch (error) { this.errors.claude = failure(error); }
		finally { this.busy = false; this.loading.delete('claude'); this.change.fire(); }
	}
	async disconnectClaude(): Promise<void> {
		if (this.busy || !this.linked) { return; }
		const disconnect = vscode.l10n.t('Disconnect');
		const result = await vscode.window.showWarningMessage(vscode.l10n.t('Disconnect Claude from Margin?'), {
			modal: true, detail: vscode.l10n.t('This removes the saved API key for all projects in this profile. Your files and conversations stay here.')
		}, disconnect);
		if (result !== disconnect) { return; }
		this.busy = true;
		try {
			await this.context.secrets.delete(secret);
			this.invalidate('claude'); this.linked = false; this.credentialId = undefined; this.grant = undefined; this.problem = undefined; this.invalid = false; this.claudeModels = [];
			await Promise.all([this.context.globalState.update(catalog, undefined), this.context.workspaceState.update(reviews, undefined)]);
		} catch { this.errors.claude = vscode.l10n.t('Couldn’t remove the API key. Check your keychain.'); }
		finally { this.busy = false; this.change.fire(); }
	}
	refresh(force: boolean): void {
		if (force) { void this.terminal.detect(); }
		if (!this.pi.ready || this.disposed) { return; }
		if (this.pi.subscription && (force || !this.limits.chatgpt || Date.now() - this.limits.chatgpt.updatedAt > 60000 ||
			this.limits.chatgpt.windows.some(w => w.resetsAt && w.resetsAt <= Date.now()))) { void this.check('chatgpt'); }
		// Anthropic reports model-specific buckets with Messages responses. Do not
		// spend tokens or replace those buckets with the unrelated Models endpoint.
		if (this.linked && (force || !this.claudeModels.length)) { void this.check('claude'); }
	}
	private async check(agent: Agent): Promise<void> {
		if (this.loading.has(agent) || this.busy) { return; }
		const original = this.version[agent];
		this.loading.add(agent); delete this.errors[agent]; this.change.fire();
		try {
			if (agent === 'chatgpt') {
				const profile = await this.pi.probe('codex_usage');
				if (original === this.version[agent] && profile.limits) { this.limits.chatgpt = profile.limits; }
			} else {
				const entry = await this.credential();
				if (!entry || entry.id !== this.credentialId || original !== this.version[agent]) { return; }
				const profile = await this.pi.probe('claude_models', entry.key);
				if (original === this.version[agent]) {
					this.invalid = false; await this.saveModels(profile);
				}
			}
		} catch (error) {
			if (original === this.version[agent]) {
				this.errors[agent] = failure(error);
				if (agent === 'claude' && issue(error) === 'expired') { this.invalid = true; }
			}
		} finally {
			if (original === this.version[agent]) { this.loading.delete(agent); this.change.fire(); }
		}
	}
	async prompt(context: { model?: string; automatic?: boolean; format?: string; [key: string]: unknown }, signal: AbortSignal, delta?: (text: string) => void): Promise<string> {
		if (this.active === 'chatgpt') {
			const model = context.format === 'complete' && this.models.some(item => item.id === context.model) ? context.model : this.model;
			return this.pi.prompt({ ...context, model }, signal, delta);
		}
		if ((context.automatic || context.format === 'complete') && !this.live) { throw new Error('cancelled'); }
		const version = this.version.claude;
		try {
			const entry = await this.credential();
			if (signal.aborted || version !== this.version.claude || this.current !== 'claude') { throw new Error('cancelled'); }
			if (!entry || entry.id !== this.credentialId || !this.subscription) { throw new Error(vscode.l10n.t('Reconnect Claude in Agents & usage.')); }
			const text = await this.pi.prompt({ ...context, model: this.model }, signal, delta, entry.key);
			if (version === this.version.claude && !signal.aborted) { this.problem = undefined; delete this.errors.claude; this.change.fire(); }
			return text;
		} catch (error) {
			if (!signal.aborted && version === this.version.claude && (error as Error).message !== 'cancelled') {
				const code = issue(error);
				this.invalid = code === 'expired';
				this.problem = this.invalid ? undefined : code === 'model' || code === 'access' ? 'model' : code === 'plan' ? 'plan' : code === 'network' ? 'network' : 'other';
				this.errors.claude = failure(error); this.change.fire();
			}
			throw error;
		}
	}
	dispose(): void {
		this.disposed = true; this.invalidate('claude'); this.invalidate('chatgpt');
		for (const listener of this.listeners) { listener.dispose(); }
		this.change.dispose();
	}
}
