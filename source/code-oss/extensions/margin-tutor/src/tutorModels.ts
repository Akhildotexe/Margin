/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { askClaudeCode, ClaudeLimitError, claudeModel } from './claudeTutor';
import { locate } from './localProviders';
import type { ProviderLogin } from './providerLogin';
import { apiBase, modelRequest, type Protocol } from './modelEndpoint';
import type { PiClient } from './piClient';

type Model = { id: string; model: string; source: string; claude?: boolean; protocol?: Protocol; endpoint?: string; provider?: string; keyed?: boolean };
const savedKey = 'margin.tutor.models.v1';
export const selectedKey = 'margin.tutor.selected.v1';
const secretKey = (id: string) => 'margin.model.' + id;

export class TutorModels {
	constructor(private readonly context: vscode.ExtensionContext, private readonly pi: PiClient, private readonly login: ProviderLogin, private readonly changed: () => void,
		private readonly stage?: (id: string | undefined, label: string) => void) { }

	private draft?: { id?: string; token: string; label: string };
	private limit?: string;
	get claudeLimit(): string | undefined { return this.limit; }

	async chooseProjectTutor() {
		let selection: typeof this.draft;
		const picker = new TutorModels(this.context, this.pi, this.login, this.changed, (id, label) => {
			selection = { id, label, token: randomUUID() };
			this.draft = selection;
		});
		await picker.choose();
		return selection;
	}

	projectTutor(token: unknown): string | undefined {
		return this.draft && token === this.draft.token ? this.draft.id : this.active?.id;
	}

	private get saved(): Model[] { return this.context.globalState.get<Model[]>(savedKey, []); }
	get active(): Model | undefined {
		const id = this.context.workspaceState.get<string>(selectedKey);
		if (id?.startsWith('claude:')) {
			return { id, model: id.slice(7), source: 'Claude Code', claude: true };
		}
		if (!id) { return; }
		// A connection removed in another project must never silently send this project's code to Codex.
		return this.saved.find(m => m.id === id) ?? { id, model: vscode.l10n.t('Choose a model'), source: vscode.l10n.t('Removed model') };
	}
	get state() {
		const selected = this.active?.id;
		return this.saved.map(m => ({ id: m.id, name: m.model, source: m.source, active: selected === m.id }));
	}

	get label(): string | undefined {
		const active = this.active;
		return active?.claude ? 'Claude Code · ' + active.model : active?.model;
	}

	async choose(): Promise<void> {
		const current = this.active;
		const selected = current?.claude ? 'claude' : current?.id ?? (this.pi.subscription ? 'codex' : undefined);
		const choices = [
			{ label: 'Codex', description: this.pi.subscription ? 'ChatGPT' : vscode.l10n.t('Sign in with ChatGPT'), id: 'codex' },
			{ label: 'Claude Code', description: vscode.l10n.t('Installed app · Default, Sonnet, Opus or Haiku'), id: 'claude' },
			...this.saved.map(m => ({ label: m.model, description: m.source, id: m.id })),
			{ label: vscode.l10n.t('Local model…'), description: 'Ollama, LM Studio', id: 'local' },
			{ label: 'Pi…', description: vscode.l10n.t('Available Pi models'), id: 'pi' },
			{ label: vscode.l10n.t('Custom provider…'), description: 'OpenAI, Anthropic, Gemini', id: 'custom' }
		];
		choices.sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
		const selection = await vscode.window.showQuickPick(choices.map(c => ({ ...c,
			description: c.id === selected ? vscode.l10n.t('Selected · {0}', c.description) : c.description
		})), { title: this.stage ? vscode.l10n.t('Choose Margo’s model for the new project') : vscode.l10n.t('Choose Margo’s model for this project'), matchOnDescription: true, ignoreFocusOut: true });
		if (!selection) { return; }
		if (['local', 'pi', 'custom'].includes(selection.id)) { await this.add(selection.id); return; }
		await this.use(selection.id);
	}

	private async chooseClaude(): Promise<Model | undefined> {
		if (!await locate('claude')) {
			const setup = vscode.l10n.t('Set up Claude Code');
			if (await vscode.window.showInformationMessage(vscode.l10n.t('Install Claude Code to use it with Margo.'), setup) === setup) {
				await vscode.commands.executeCommand('margin.agentLink', 'setup');
			}
			return;
		}
		const choice = await vscode.window.showQuickPick([
			{ label: vscode.l10n.t('Claude Code default'), model: 'default' },
			{ label: 'Sonnet', model: 'sonnet' }, { label: 'Opus', model: 'opus' }, { label: 'Haiku', model: 'haiku' },
			{ label: vscode.l10n.t('Enter a Claude model ID…'), model: '' }
		], { title: vscode.l10n.t('Choose a Claude Code model'), ignoreFocusOut: true });
		if (!choice) { return; }
		const model = choice.model || (await vscode.window.showInputBox({ title: 'Claude Code', prompt: vscode.l10n.t('Enter the model ID supported by your installation.'),
			validateInput: v => claudeModel(v.trim()) ? undefined : vscode.l10n.t('Enter a valid model ID.') }))?.trim();
		if (!model) { return; }
		return { id: 'claude:' + model, model, source: 'Claude Code', claude: true };
	}

	async add(kind: unknown): Promise<void> {
		const id = randomUUID();
		if (kind === 'pi') {
			const models = this.pi.piModels;
			if (!models.length) {
				void vscode.window.showInformationMessage(vscode.l10n.t('Pi has no available models yet. Connect Codex or configure a provider in Pi, then reconnect the tutor.'));
				return;
			}
			const choice = await vscode.window.showQuickPick(models.map(m => ({ label: m.id, description: m.provider, model: m })),
				{ title: vscode.l10n.t('Choose a Pi model'), matchOnDescription: true, ignoreFocusOut: true });
			if (choice) { await this.save({ id, model: choice.model.id, provider: choice.model.provider, source: 'Pi · ' + choice.model.provider }); }
			return;
		}
		if (kind !== 'local' && kind !== 'custom') { return; }
		let preset = '';
		let protocol: Protocol = 'chat';
		let defaultUrl = '';
		if (kind === 'custom') {
			const options: { label: string; description: string; protocol: Protocol; url: string }[] = [
				{ label: 'OpenAI-compatible', description: 'Chat Completions · OpenRouter, Groq, Mistral, DeepSeek…', protocol: 'chat', url: '' },
				{ label: 'OpenAI Responses', description: '/responses', protocol: 'responses', url: 'https://api.openai.com/v1' },
				{ label: 'Anthropic Messages', description: '/messages', protocol: 'anthropic', url: 'https://api.anthropic.com/v1' },
				{ label: 'Google Gemini', description: 'Generate content', protocol: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta' }
			];
			const choice = await vscode.window.showQuickPick(options, { title: vscode.l10n.t('Which API does your provider use?'), matchOnDescription: true, ignoreFocusOut: true });
			if (!choice) { return; }
			protocol = choice.protocol;
			defaultUrl = choice.url;
		}
		if (kind === 'local') {
			const choice = await vscode.window.showQuickPick([
				{ label: 'Ollama', description: '127.0.0.1:11434', url: 'http://127.0.0.1:11434/v1' },
				{ label: 'LM Studio', description: '127.0.0.1:1234', url: 'http://127.0.0.1:1234/v1' },
				{ label: vscode.l10n.t('Other local server'), description: 'OpenAI compatible', url: '' }
			], { title: vscode.l10n.t('Which server is running on your computer?'), ignoreFocusOut: true });
			if (!choice) { return; }
			preset = choice.url;
		}
		const address = preset || await vscode.window.showInputBox({
			title: vscode.l10n.t('Connect a model server'), value: defaultUrl, ignoreFocusOut: true,
			prompt: vscode.l10n.t('API base URL including the version. Leave out credentials and query parameters.'),
			placeHolder: kind === 'local' ? 'http://127.0.0.1:8080/v1' : 'https://example.com/v1',
			validateInput: value => apiBase(value) ? undefined : vscode.l10n.t('Use HTTPS or a local address such as http://localhost:8080/v1.')
		});
		const endpoint = address && apiBase(address);
		if (!endpoint) { return; }
		const source = new URL(endpoint).host;
		let key: string | undefined;
		if (!preset) {
			key = await vscode.window.showInputBox({
				title: vscode.l10n.t('Connect to {0}', source), password: true, ignoreFocusOut: true,
				prompt: vscode.l10n.t('Optional API key for this server. Press Enter to skip. Saved in secure storage.')
			});
			if (key === undefined) { return; }
			key = key.trim();
		}
		const ids = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: vscode.l10n.t('Finding models…') },
			() => modelRequest(endpoint, key, AbortSignal.timeout(6000), undefined, protocol).catch(() => []));
		let model: string | undefined;
		if (ids.length) {
			const choice = await vscode.window.showQuickPick([...ids.map(label => ({ label, manual: false })),
				{ label: vscode.l10n.t('Enter a model ID…'), manual: true }], { title: vscode.l10n.t('Choose a model on {0}', source), ignoreFocusOut: true });
			if (!choice) { return; }
			if (!choice.manual) { model = choice.label; }
		}
		model ??= (await vscode.window.showInputBox({
			title: vscode.l10n.t('Model ID on {0}', source), ignoreFocusOut: true,
			prompt: ids.length ? vscode.l10n.t('Enter the exact model ID.') : vscode.l10n.t('No models found. Check that the server is running or enter a model ID to save it for later.'),
			validateInput: value => value.trim() && value.length <= 200 ? undefined : vscode.l10n.t('Enter a model ID.')
		}))?.trim();
		if (model) { await this.save({ id, model, endpoint, source, protocol, keyed: !!key }, key); }
	}

	private async save(entry: Model, key?: string): Promise<void> {
		const saved = this.saved;
		const previous = saved.find(m => m.model === entry.model && m.endpoint === entry.endpoint && m.provider === entry.provider && (m.protocol ?? 'chat') === (entry.protocol ?? 'chat'));
		if (previous) { entry.id = previous.id; }
		if (key) { await this.context.secrets.store(secretKey(entry.id), key); }
		else if (previous?.keyed) { entry.keyed = true; }
		await this.context.globalState.update(savedKey, [...saved.filter(m => m.id !== entry.id), entry]);
		this.changed();
		await this.use(entry.id);
	}

	async use(id: unknown): Promise<void> {
		const entry = id === 'claude' ? await this.chooseClaude() : this.saved.find(m => m.id === id);
		if (!entry && id !== 'codex') { return; }
		if (id === 'codex' && (!this.active || this.stage)) {
			this.stage?.(undefined, 'Codex');
			if (!this.pi.subscription) { await vscode.commands.executeCommand('margin.connect'); }
			return;
		}
		const label = entry?.claude ? 'Claude Code · ' + entry.model : entry?.model ?? 'Codex';
		const action = vscode.l10n.t('Use in Tutor');
		const answer = await vscode.window.showInformationMessage(this.stage ? vscode.l10n.t('Use {0} for the new project?', label) : vscode.l10n.t('Use {0} for this project?', label), {
			modal: true, detail: vscode.l10n.t('Margo will send your questions, recent chat, code, diagnostics and attachments to {0}. Live help also sends context automatically while you type. Cancel to keep your current tutor.', entry?.endpoint ?? entry?.source ?? 'ChatGPT')
		}, action);
		if (answer !== action) { return; }
		if (entry?.claude && !await this.login.ensureClaude()) { return; }
		if (this.stage) { this.stage(entry?.id, label); return; }
		await this.context.workspaceState.update(selectedKey, entry?.id);
		if (id === 'codex' && !this.pi.subscription) { await vscode.commands.executeCommand('margin.connect'); }
		this.changed();
	}

	async remove(id: unknown): Promise<void> {
		const entry = this.saved.find(m => m.id === id);
		if (!entry) { return; }
		const remove = vscode.l10n.t('Remove');
		if (await vscode.window.showWarningMessage(vscode.l10n.t('Remove {0} from Margin?', entry.model), {
			modal: true, detail: vscode.l10n.t('This removes the saved connection and its key. Choose a new tutor in any project using it. The model stays on its server.')
		}, remove) !== remove) { return; }
		await this.context.globalState.update(savedKey, this.saved.filter(m => m.id !== id));
		this.changed();
		await this.context.secrets.delete(secretKey(entry.id));
	}

	async prompt(entry: Model, request: object, signal: AbortSignal): Promise<string> {
		// The provider bridge is packaged separately. Resolve its shared
		// instructions relative to that entry point, independent of the workspace.
		const loadHarness = createRequire(join(this.pi.resources, 'Harness', 'bridge.mjs'));
		const { promptFor, contextFor } = loadHarness('./prompts.cjs');
		if (entry.claude) {
			const file = await locate('claude');
			if (!file) { throw new Error(vscode.l10n.t('This model requires Claude Code. Install it or choose another model.')); }
			try {
				const reply = await askClaudeCode(file, entry.model, promptFor(request), contextFor(request), signal, this.pi.node);
				if (this.limit && !signal.aborted) { this.limit = undefined; this.changed(); }
				return reply;
			} catch (error) {
				if (signal.aborted) { throw new Error('cancelled'); }
				if (error instanceof ClaudeLimitError) {
					this.limit = error.period === 'weekly' ? vscode.l10n.t('This account reached its weekly limit. Wait for it to reset or choose another model for Margo.')
						: error.period === 'session' ? vscode.l10n.t('This account reached its session limit. Wait for it to reset or choose another model for Margo.')
						: vscode.l10n.t('This account reached its usage limit. Try again later or choose another model for Margo.');
					this.changed();
					throw new Error(this.limit);
				}
				throw new Error(vscode.l10n.t('Margo couldn’t get a reply. Check sign-in and limits in Usage or choose another model.'));
			}
		}
		if (!entry.endpoint) { throw new Error(vscode.l10n.t('This model was removed. Choose another model for Margo.')); }
		try {
			const key = entry.keyed ? await this.context.secrets.get(secretKey(entry.id)) : undefined;
			if (entry.keyed && !key) { throw new Error(); }
			const [text] = await modelRequest(entry.endpoint, key, AbortSignal.any([signal, AbortSignal.timeout(120000)]), {
				model: entry.model, stream: false,
				messages: [{ role: 'system', content: promptFor(request) }, { role: 'user', content: JSON.stringify(contextFor(request)) }]
			}, entry.protocol);
			return text;
		} catch {
			throw new Error(vscode.l10n.t('Couldn’t get a reply from {0}. Check the server, model ID and credentials in Usage.', entry.source));
		}
	}
}
