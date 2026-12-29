/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ProviderLogin } from './providerLogin';
import { TutorModels } from './tutorModels';
import { ClaudeCode } from './claudeCode';
import { LocalProviders } from './localProviders';
import { Limits, PiClient } from './piClient';

export class AgentManager implements vscode.Disposable {
	readonly terminal: ClaudeCode;
	readonly local: LocalProviders;
	private readonly change = new vscode.EventEmitter<void>();
	readonly onDidChange = this.change.event;
	private readonly listeners: vscode.Disposable[];
	private checking = false;
	private disposed = false;
	private limits?: Limits;
	private error?: string;
	private version = 0;

	readonly login: ProviderLogin;
	readonly tutor: TutorModels;

	constructor(readonly pi: PiClient, context: vscode.ExtensionContext) {
		this.local = new LocalProviders(pi.node);
		this.login = new ProviderLogin(() => this.change.fire(), pi.node);
		this.tutor = new TutorModels(context, pi, this.login, () => this.change.fire());
		this.terminal = new ClaudeCode(pi);
		this.listeners = [this.login,
			this.terminal, this.terminal.onDidChange(() => this.change.fire()),
			this.local, this.local.onDidChange(() => this.change.fire()),
			pi.onDidChange(() => {
				if (!pi.subscription) {
					this.version++; this.checking = false;
					this.limits = undefined; this.error = undefined;
				}
				this.change.fire();
			})
		];
		void this.local.detect();
	}
	get ready(): boolean {
		const active = this.tutor.active;
		return active && !active.provider ? !!(active.endpoint || active.claude) : this.pi.ready;
	}
	get subscription(): boolean {
		const entry = this.tutor.active;
		return entry && entry.provider !== 'openai-codex' ? this.ready : this.pi.subscription;
	}
	get models() {
		const entry = this.tutor.active;
		return entry ? [{ id: entry.model, name: entry.model }] : this.pi.models;
	}
	get model(): string {
		if (this.tutor.active) { return this.tutor.active.model; }
		const fallback = 'gpt-6-astra';
		const id = vscode.workspace.getConfiguration('margin').get('model', fallback);
		return !this.models.length || this.models.some(item => item.id === id) ? id : this.models.find(item => item.id === fallback)?.id ?? this.models[0].id;
	}
	get connection() {
		const entry = this.tutor.active;
		if (!entry || entry.provider === 'openai-codex') { return this.pi.connection; }
		if (!this.subscription) { return { ...this.pi.connection, subscription: false, ready: false, message: entry.source, issue: undefined, tutorIssue: undefined }; }
		const tutorIssue = entry.claude && this.tutor.claudeLimit ? 'plan' as const : undefined;
		return { ...this.pi.connection, subscription: true, ready: true, message: entry.source, issue: undefined, tutorIssue, loggingIn: false, prompt: '' };
	}
	get state() {
		const terminal = this.terminal.state;
		const login = this.login.state('claude');
		return {
			ready: this.pi.ready, models: this.tutor.state,
			tutorLabel: this.tutor.label ?? (this.pi.subscription ? 'Codex' : undefined),
			claudeModel: this.tutor.active?.claude ? this.tutor.active.model : undefined,
			terminal: terminal && { ...terminal, ...login, error: login.error || this.tutor.claudeLimit || terminal.error },
			local: this.local.state.map(item => ({ ...item, ...this.login.state(item.id) })),
			chatgpt: { linked: this.pi.subscription, checking: this.checking, limits: this.limits, error: this.error, connection: this.pi.connection }
		};
	}

	async chooseModel(model: string): Promise<void> {
		if (this.tutor.active || !this.models.some(item => item.id === model)) { return; }
		await vscode.workspace.getConfiguration('margin').update('model', model, vscode.ConfigurationTarget.Global);
	}

	async refresh(force: boolean): Promise<void> {
		if (this.disposed) { return; }
		if (force) { void this.terminal.detect(); void this.local.detect(); }
		void this.login.refresh(force);
		if (!this.pi.ready || !this.pi.subscription || this.checking) { return; }
		if (!force && this.limits && Date.now() - this.limits.updatedAt < 60000 &&
			!this.limits.windows.some(w => w.resetsAt && w.resetsAt <= Date.now())) { return; }
		const original = this.version;
		this.checking = true; this.error = undefined; this.change.fire();
		try {
			const profile = await this.pi.probe('codex_usage');
			if (original === this.version) { this.limits = profile.limits; }
		} catch (error) {
			if (original === this.version) {
				this.error = error instanceof Error ? error.message : vscode.l10n.t('Couldn’t check usage. Please try again.');
			}
		} finally {
			if (original === this.version) { this.checking = false; this.change.fire(); }
		}
	}

	prompt(context: { model?: string; format?: string; [key: string]: unknown }, signal: AbortSignal, delta?: (text: string) => void): Promise<string> {
		const entry = this.tutor.active;
		if (entry) {
			if (!vscode.workspace.isTrusted) { return Promise.reject(new Error(vscode.l10n.t('Trust the project before using your model.'))); }
			if (entry.provider) { return this.pi.prompt({ ...context, model: entry.model }, signal, delta, entry.provider); }
			return this.tutor.prompt(entry, context, signal);
		}
		const model = context.format === 'complete' && this.models.some(item => item.id === context.model) ? context.model : this.model;
		return this.pi.prompt({ ...context, model }, signal, delta);
	}

	dispose(): void {
		this.disposed = true; this.version++;
		for (const listener of this.listeners) { listener.dispose(); }
		this.change.dispose();
	}
}
