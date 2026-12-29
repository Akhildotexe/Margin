/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { join, dirname, basename } from 'node:path';
import { lstat, readFile, mkdir, cp } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { spawn, ChildProcess } from 'node:child_process';
import { homedir } from 'node:os';
import { discoverProjectMcps } from './mcpDiscovery';
import { ProjectSetup } from './projects';
import type { StartStyle } from './starter';
import { AgentManager } from './agents';
import { providers } from './localProviders';
import { PiClient } from './piClient';
import { startVitals } from './vitals';
import { GuideStep, anchorStep, parseGuidance, quoteShell } from './guidance';
import { LiveContext, liveAction, liveDelay, liveKey } from './live';
import { cleanCompletion } from './suggest';
import { stepAt, TypingFeedback } from './typingFeedback';

interface Lesson { title: string; steps: GuideStep[]; index: number; uri: string; version: number; code: string; stale: boolean }
interface ChatMessage { role: 'user' | 'assistant'; text: string }
interface RunEvidence { uri: string; documentVersion: number; exitCode?: number; output: string; finishedAt?: string }
interface ViewMessage { command: string; agent?: string; value?: string; model?: string; effort?: string; typingHints?: boolean; followCursor?: boolean; pauseSeconds?: number }
type PillState = 'idle' | 'watching' | 'thinking' | 'paused' | 'offline';
const labGoal = 'Lab 8-2: Read ch08_textFile.txt once. Calculate the total lines and average number of words per line. Also calculate average words per sentence. Explain your definition of a sentence. Use the actual file counts, not illustrative numbers. Print a heading identifying the input file.';

/** Internal workbench commands are optional at runtime; a missing one must never break tutoring. */
function workbench(command: string, ...args: unknown[]): void {
	void vscode.commands.executeCommand(command, ...args).then(undefined, () => { /* Core companion unavailable in this host. */ });
}

class Tutor implements vscode.WebviewViewProvider, vscode.Disposable {
	private readonly disposables: vscode.Disposable[] = [];
	private readonly pi: PiClient;
	private readonly agents: AgentManager;
	private readonly typing = new TypingFeedback(feedback => {
		if (this.disposed) { return; }
		const note = feedback.note;
		workbench('margin.internal.typing', note?.marks && !this.config.get('codeMarks', true)
			? { ...feedback, note: { ...note, marks: undefined } } : feedback);
		void this.view?.webview.postMessage({ type: 'typing', feedback });
	});
	private readonly status: vscode.StatusBarItem;
	private readonly log = vscode.window.createOutputChannel('Margin Tutor', { log: true });
	private view?: vscode.WebviewView;
	private editor?: vscode.TextEditor;
	private controller?: AbortController;
	private chatting = false;
	private suggestion?: AbortController;
	private checking = false;
	private timer?: ReturnType<typeof setTimeout>;
	private saveTimer?: ReturnType<typeof setTimeout>;
	private voice?: ChildProcess;
	private task?: vscode.TaskExecution;
	private stopping = false;
	private launching = false;
	private runCommand = '';
	private outputPipe?: Server;
	private connected = false;
	private lastReview = 0;
	private lastAutoKey = '';
	private lastPill = '';
	private lastSuggestAt = 0;
	private suggestCache?: { key: string; text: string };
	private quietUntil = 0;
	private notesQuietUntil = 0;
	private liveStatus = '';
	private lesson?: Lesson;
	private observation?: GuideStep;
	private runEvidence?: RunEvidence;
	private history: ChatMessage[] = [];
	private references: { name: string; text: string }[] = [];
	private disposed = false;
	private busy = '';
	private error = '';
	private notice = '';
	private showSettings = false;
	private goal: string;
	private starter?: { next: string; style: StartStyle; uri: string; edited?: boolean };
	private readonly resources: string;

	constructor(private readonly context: vscode.ExtensionContext) {
		// Keep deeply nested provider packages within Windows path limits.
		this.resources = join(context.extensionPath, process.platform === 'win32' ? '../../../Margo' : 'resources');
		this.pi = new PiClient(this.resources, join(context.globalStorageUri.fsPath, 'Pi'));
		this.agents = new AgentManager(this.pi, context);
		let activeModel = this.agents.tutor.active?.id;
		this.goal = context.workspaceState.get(this.goalKey, '');
		this.starter = context.workspaceState.get('starter');
		this.editor = this.sourceEditor(vscode.window.activeTextEditor);
		this.loadSession();
		this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
		this.status.command = 'margin.open'; this.status.show();
		this.disposables.push(this.agents, this.pi, this.status, this.log, this.typing, this.agents.onDidChange(() => {
			if (activeModel !== this.agents.tutor.active?.id) {
				activeModel = this.agents.tutor.active?.id;
				this.stop(); this.suggestCache = undefined; this.error = ''; this.lastAutoKey = '';
			}
			const justConnected = this.agents.subscription && !this.connected;
			if (justConnected) { this.error = ''; this.lastAutoKey = ''; }
			if (this.connected && !this.agents.subscription) {
				this.stop();
				if (this.agents.connection.issue) { this.error = this.agents.connection.message; }
				workbench('margin.internal.settle', {});
			}
			this.connected = this.agents.subscription;
			this.publishAgents();
			this.refresh();
			if (justConnected) { this.scheduleReview(); }
		}));
		const command = (id: string, handler: (...args: unknown[]) => unknown) => this.disposables.push(vscode.commands.registerCommand(id, handler));
		const projects = new ProjectSetup(context);
		command('margin.planProject', (idea, style, language) => projects.plan(idea, style, language));
		command('margin.chooseProjectLocation', id => projects.chooseLocation(id));
		command('margin.chooseProjectTutor', () => this.agents.tutor.chooseProjectTutor());
		command('margin.createProject', (id, name, token) => projects.create(id, name, this.agents.tutor.projectTutor(token)));
		command('margin.agentLink', page => {
			const links = new Map([
				['chatgpt', 'https://chatgpt.com/codex/settings/usage'], ['claude', 'https://claude.ai/settings/usage'],
				['setup', 'https://code.claude.com/docs/en/quickstart'],
				...providers.map(({ id, setup }) => [id, setup] as const)
			]);
			const url = typeof page === 'string' ? links.get(page) : undefined;
			if (url) { return vscode.env.openExternal(vscode.Uri.parse(url)); }
			return false;
		});
		command('margin.loginAgent', id => typeof id === 'string' && this.agents.login.login(id));
		command('margin.cancelAgentLogin', id => { if (typeof id === 'string') { this.agents.login.cancel(id); } });
		command('margin.chooseTutor', () => this.agents.tutor.choose());
		command('margin.addTutorModel', kind => this.agents.tutor.add(kind));
		command('margin.useTutorModel', id => this.agents.tutor.use(id));
		command('margin.removeTutorModel', id => this.agents.tutor.remove(id));
		command('margin.openAgentTerminal', id => id === undefined ? this.agents.terminal.open() : this.agents.local.open(id));
		const discoveryFolder = (resource: unknown) => {
			const access = vscode.workspace.getConfiguration('chat.mcp').get('access');
			if (vscode.env.remoteName || !vscode.workspace.isTrusted || access === 'none' || access === 'registry') { return; }
			return vscode.workspace.workspaceFolders?.find(folder => folder.uri.scheme === 'file' && folder.uri.toString() === resource);
		};
		command('margin.discoverProjectMcps', async resource => {
			const folder = discoveryFolder(resource);
			if (!folder) { return; }
			const findings = await discoverProjectMcps(folder.uri.fsPath, homedir());
			if (discoveryFolder(resource)) { return findings; }
			return;
		});
		command('margin.openMcpChild', async (resource, name) => {
			const folder = discoveryFolder(resource);
			if (!folder || typeof name !== 'string' || !name || name.startsWith('.') || basename(name) !== name) { return; }
			const path = join(folder.uri.fsPath, name);
			if (!(await lstat(path)).isDirectory() || !discoveryFolder(resource)) { return; }
			await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(path), { forceNewWindow: true });
		});
		command('margin.agentStatus', () => this.agents.state);
		command('margin.refreshAgents', force => this.agents.refresh(force === true));
		command('margin.signIn', () => this.pi.login());
		command('margin.reopenSignIn', () => this.pi.openBrowser());
		command('margin.reconnectTutor', () => this.pi.reconnect());
		command('margin.connectionStatus', () => this.accountState());
		command('margin.submitSignIn', value => { if (typeof value === 'string' && value) { this.pi.submitLogin(value); } });
		command('margin.cancelSignIn', () => this.pi.cancelLogin());
		command('margin.open', () => this.open());
		// Only an explicitly selected text result becomes a tutor reference. The model receives no tools.
		command('margin.attachServerResult', (server, tool, text) => {
			if (typeof server !== 'string' || typeof tool !== 'string' || typeof text !== 'string' || !text || this.references.length >= 6) { return false; }
			const name = ('MCP · ' + server + ' · ' + tool).slice(0, 180);
			let label = name;
			for (let n = 2; this.references.some(r => r.name === label); n++) { label = name + ' (' + n + ')'; }
			this.references.push({ name: label, text: text.slice(0, 16000) });
			this.showSettings = false;
			this.open(); this.refresh();
			return true;
		});
		command('margin.ask', () => this.ask());
		command('margin.review', () => this.requestGuidance('review'));
		command('margin.guide', () => this.requestGuidance('guide'));
		command('margin.checkStep', () => this.checkStep());
		command('margin.skipStep', () => this.skipStep());
		command('margin.moreHint', () => this.moreHint());
		command('margin.dismissHint', () => { this.quietUntil = Date.now() + 60000; this.stopDocumentWork(); this.typing.clear(); this.observation = undefined; this.liveStatus = vscode.l10n.t('Hint dismissed · giving you a minute to work'); this.refresh(); });
		command('margin.dismissNote', () => { this.notesQuietUntil = Date.now() + 60000; this.typing.clear(); this.refresh(); });
		command('margin.speak', value => this.speak(typeof value === 'string' ? value : undefined));
		command('margin.explain', () => this.chat(vscode.l10n.t('Explain my selected code. Walk me through how it works and help me reason about it.')));
		command('margin.setGoal', () => this.setGoal());
		command('margin.run', () => this.run());
		command('margin.toggleLive', () => this.toggleLive());
		command('margin.settings', () => { this.showSettings = true; this.open(); this.refresh(); });
		command('margin.openLab', () => this.openLab());
		command('margin.tour', () => this.tour());
		this.disposables.push(
			vscode.window.registerWebviewViewProvider('margin.tutor', this, { webviewOptions: { retainContextWhenHidden: true } }),
			vscode.languages.registerInlineCompletionItemProvider([{ scheme: 'file' }, { scheme: 'untitled' }], {
				provideInlineCompletionItems: (document, position, context, token) => this.inlineSuggestions(document, position, context, token)
			}),
			vscode.workspace.onDidGrantWorkspaceTrust(() => { workbench('margin.internal.runStatus', { state: 'cancelled' }); this.refresh(); this.scheduleReview(); }),
			vscode.window.onDidChangeActiveTextEditor(() => this.updateSourceEditor()),
			vscode.window.onDidChangeVisibleTextEditors(() => this.updateSourceEditor()),
			vscode.window.onDidChangeTextEditorSelection(event => {
				const line = this.typing.cursorLine;
				if (event.textEditor !== this.editor || line === undefined) { return; }
				const selection = event.selections[0];
				if (event.selections.length !== 1 || selection.start.line !== line || selection.end.line !== line) { this.typing.clear(); }
				else if (!selection.isEmpty) { this.typing.selectOnLine(); }
			}),
			vscode.workspace.onDidChangeTextDocument(event => {
				if (event.document !== this.editor?.document || !event.contentChanges.length) { return; }
				if (this.starter?.uri === event.document.uri.toString() && !this.starter.edited) {
					this.starter.edited = true;
					void this.context.workspaceState.update('starter', this.starter);
				}
				this.onEdit(event);
			}),
			vscode.languages.onDidChangeDiagnostics(event => {
				const doc = this.editor?.document;
				if (!doc || !event.uris.some(uri => uri.toString() === doc.uri.toString())) { return; }
				this.typing.diagnostics(doc);
				if (!this.timer) { this.scheduleReview(); }
			}),
			vscode.window.onDidChangeWindowState(state => {
				if (!state.focused) { this.stopDocumentWork(); this.typing.clear(); this.refresh(); } else { this.scheduleReview(); }
			}),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('margin')) {
					this.typing.clear(); this.cancelSuggestion(); this.suggestCache = undefined;
					if (event.affectsConfiguration('margin.model') && !this.agents.tutor.active) {
						this.stop(); this.lastAutoKey = '';
						if (this.pi.connection.tutorIssue === 'model') { this.error = ''; this.pi.clearModelIssue(); }
					}
					if (!this.live) { this.stopDocumentWork(); workbench('margin.internal.clear'); }
					else if (event.affectsConfiguration('margin.live')) { this.restoreHint(); }
					this.refresh(); this.scheduleReview();
				}
				else if (event.affectsConfiguration('workbench.reduceMotion')) { this.refresh(); }
			}),
			vscode.tasks.onDidEndTaskProcess(event => {
				if (event.execution !== this.task || !this.runEvidence) { return; }
				this.closeOutputPipe();
				this.runEvidence.exitCode = event.exitCode; this.runEvidence.finishedAt = new Date().toISOString();
				this.task = undefined;
				const stopped = this.stopping;
				this.stopping = false;
				const state = stopped ? 'cancelled' : event.exitCode === 0 ? 'finished' : 'failed';
				workbench('margin.internal.runStatus', { state, file: basename(vscode.Uri.parse(this.runEvidence.uri).fsPath), exitCode: event.exitCode });
				this.notice = stopped ? vscode.l10n.t('Run stopped.') : state === 'finished' ? vscode.l10n.t('Run complete.')
					: vscode.l10n.t('Run failed. Open the terminal to see the error.');
				this.refresh();
				if (stopped) { return; }
				// A finished run of the lesson's file is evidence for whatever the current step asks, so check it now.
				const doc = this.editor?.document;
				if (this.canWatch && this.agents.subscription && !this.agents.connection.tutorIssue && !this.busy && this.lesson && this.lesson.uri === this.runEvidence.uri &&
					doc?.uri.toString() === this.runEvidence.uri && this.runEvidence.documentVersion === doc.version && this.lesson.steps[this.lesson.index]) {
					void this.checkStep(true, true).catch(error => this.report(error));
					return;
				}
				this.scheduleReview();
			}),
			vscode.tasks.onDidEndTask(event => {
				// Tasks that fail before starting a process may have no exit event.
				if (event.execution !== this.task) { return; }
				this.closeOutputPipe();
				workbench('margin.internal.runStatus', { state: this.stopping ? 'cancelled' : 'failed', file: basename(this.editor?.document.fileName || '') });
				this.task = undefined; this.stopping = false; this.refresh();
			}),
			vscode.window.onDidStartTerminalShellExecution(event => {
				if (!this.runCommand || event.execution.commandLine.value !== this.runCommand) { return; }
				const evidence = this.runEvidence;
				void (async () => { try { for await (const chunk of event.execution.read()) { if (evidence) { evidence.output = (evidence.output + chunk).slice(-12000); } } } finally { this.scheduleReview(); } })().catch(() => {});
			})
		);
		this.pi.start(); this.refresh(); this.restoreHint();
		void projects.resume((editor, goal, next, style) => {
			this.editor = editor; this.goal = goal;
			activeModel = this.agents.tutor.active?.id; this.publishAgents();
			this.starter = { next, style, uri: editor.document.uri.toString() };
			this.open(); this.refresh();
		}).catch(error => this.report(error));
		if (!context.globalState.get('welcomed') && (this.editor || vscode.workspace.workspaceFolders?.length)) {
			void context.globalState.update('welcomed', true); this.open();
		}
		if (context.globalState.get('pendingLab')) {
			void context.globalState.update('pendingLab', false);
			void this.openLab().catch(error => this.report(error));
		}
	}

	private get goalKey(): string { return 'goal'; }
	private loadSession(): void {
		const saved = this.context.workspaceState.get<{ history: ChatMessage[]; references: { name: string; text: string }[]; lesson?: Lesson }>('session');
		this.history = saved?.history?.filter(item => item.text?.trim()) || []; this.references = saved?.references || []; this.lesson = saved?.lesson;
		if (this.lesson) { for (const step of this.lesson.steps) { step.code = typeof step.code === 'string' ? step.code : ''; } }
		if (this.lesson && this.editor?.document.uri.toString() === this.lesson.uri) { this.lesson.stale = this.lesson.code !== this.editor.document.getText(); this.lesson.version = this.editor.document.version; }
	}
	private accountState() {
		return { ...this.pi.connection, tutorIssue: this.agents.connection.tutorIssue, tutorLabel: this.agents.tutor.label };
	}

	private publishAgents(): void {
		workbench('margin.internal.agents', this.agents.state);
		workbench('margin.internal.connection', this.accountState());
	}
	private connectActive(): void { void this.agents.tutor.choose().catch(error => this.report(error)); }

	private dismissStarter(): void {
		if (!this.starter) { return; }
		this.starter = undefined;
		void this.context.workspaceState.update('starter', undefined);
		this.refresh();
	}

	private get config(): vscode.WorkspaceConfiguration { return vscode.workspace.getConfiguration('margin'); }
	private sourceEditor(editor?: vscode.TextEditor): vscode.TextEditor | undefined {
		return editor && !editor.document.isClosed && ['file', 'untitled', 'vscode-remote'].includes(editor.document.uri.scheme) ? editor : undefined;
	}
	private updateSourceEditor(): void {
		// Workspace Trust and other dialogs can take focus without closing
		// the source underneath. Drop it when it actually leaves the grid.
		const active = this.sourceEditor(vscode.window.activeTextEditor);
		const visible = vscode.window.visibleTextEditors;
		const retained = visible.find(item => item.document === this.editor?.document);
		const editor = active ?? this.sourceEditor(retained ?? (visible.length === 1 ? visible[0] : undefined));
		if (this.editor !== editor) {
			this.stopDocumentWork(); this.typing.clear();
			if (this.editor?.document !== editor?.document) {
				this.observation = undefined; this.quietUntil = 0; this.notesQuietUntil = 0; this.suggestCache = undefined;
			}
			this.editor = editor;
			if (editor && this.lesson?.uri === editor.document.uri.toString()) {
				this.lesson.stale = this.lesson.code !== editor.document.getText(); this.lesson.version = editor.document.version;
			}
		}
		this.refresh(); this.scheduleReview();
		this.restoreHint();
	}
	private get live(): boolean { return this.config.get('live', true); }
	private get canWatch(): boolean {
		const editor = this.editor;
		return !this.disposed && this.live && vscode.window.state.focused && Date.now() >= this.quietUntil &&
			!!editor && vscode.window.activeTextEditor === editor && !editor.document.isClosed && ['file', 'untitled'].includes(editor.document.uri.scheme);
	}
	private currentStep(): GuideStep | undefined {
		if (!this.lesson) { return this.observation; }
		return this.lesson.uri === this.editor?.document.uri.toString() ? this.lesson.steps[this.lesson.index] : undefined;
	}
	/** Only restore a saved card if its source or a partially typed example still identifies the line. */
	private restoreHint(): void {
		if (this.canWatch && this.currentStep()?.target === 'code') {
			void this.showStep(false, true).catch(error => this.report(error));
		}
	}
	private open(): void { void vscode.commands.executeCommand('margin.tutor.focus'); }
	private cancelSuggestion(): void { this.suggestion?.abort(); this.suggestion = undefined; }
	/** A manual conversation uses the context captured at Send. Only edits
	 * and hints anchored in the document need invalidating on a tab change. */
	private stopDocumentWork(): void {
		if (!this.chatting) { this.stop(); return; }
		clearTimeout(this.timer); this.timer = undefined;
		this.cancelSuggestion();
	}
	private stop(cancelInline = true): void {
		clearTimeout(this.timer); this.timer = undefined;
		if (cancelInline) { this.cancelSuggestion(); }
		if (this.controller) { this.lastAutoKey = ''; this.controller.abort(); }
		this.controller = undefined; this.chatting = false; this.busy = ''; this.checking = false; this.liveStatus = '';
	}

	/** The key path only examines the edit and nearby lines. Snapshot the file once the pause expires. */
	private onEdit(event: vscode.TextDocumentChangeEvent): void {
		const wasBusy = !!this.busy;
		const step = this.currentStep();
		const becameStale = this.lesson && !this.lesson.stale && step?.target === 'code';
		this.stopDocumentWork();
		if (step?.target === 'code') {
			if (this.lesson) { this.lesson.stale = true; }
			// Follow line insertions above the anchor, even if the quote itself has been replaced.
			for (const change of event.contentChanges) {
				if (change.range.end.line < step.line - 1 || (change.range.end.line === step.line - 1 && change.range.end.character === 0 && change.text.endsWith('\n'))) {
					const delta = change.text.split('\n').length - 1 - (change.range.end.line - change.range.start.line);
					step.line = Math.max(1, step.line + delta); step.endLine = Math.max(step.line, step.endLine + delta);
				}
			}
		}
		if (this.canWatch && this.config.get('typingHints', true) && Date.now() >= this.notesQuietUntil && (!step || step.target === 'code')) {
			this.typing.edited(event, step);
		} else { this.typing.clear(); }
		if (wasBusy || becameStale) { this.refresh(); }
		this.scheduleReview();
	}

	private liveContext(): LiveContext {
		const doc = this.editor?.document;
		const step = this.lesson?.steps[this.lesson.index];
		return { live: this.live, focused: vscode.window.state.focused, connected: this.agents.ready && this.agents.subscription, goal: this.goal, busy: !!this.busy,
			uri: doc && !doc.isClosed ? doc.uri.toString() : '', version: doc?.version || 0, code: doc?.getText() || '',
			diagnostics: JSON.stringify(doc ? vscode.languages.getDiagnostics(doc.uri).slice(0, 30).map(d => [d.range.start.line, d.message]) : []),
			lesson: this.lesson && step ? { uri: this.lesson.uri, code: this.lesson.code, index: this.lesson.index, target: step.target, check: step.check } : undefined,
			run: this.runEvidence };
	}
	private scheduleReview(): void {
		clearTimeout(this.timer); this.timer = undefined;
		if (!this.canWatch || this.busy || !this.agents.ready || !this.agents.subscription || !vscode.workspace.isTrusted || this.agents.connection.tutorIssue || (this.starter && !this.starter.edited && this.starter.uri === this.editor?.document.uri.toString()) || (!this.goal && !this.lesson)) { return; }
		const step = this.currentStep();
		if (this.lesson && step?.target !== 'code') { return; }
		const doc = this.editor?.document;
		if (!doc || doc.offsetAt(doc.lineAt(doc.lineCount - 1).range.end) > 90000) { return; }
		this.timer = setTimeout(() => {
			this.timer = undefined;
			if (!this.canWatch || this.editor?.document !== doc) { return; }
			const current = this.liveContext();
			if (this.lesson?.stale && current.lesson?.uri === current.uri && current.lesson.code === current.code) {
				this.lesson.stale = false; this.refresh();
			}
			const next = liveAction(current);
			if (!next || liveKey(current) === this.lastAutoKey) { return; }
			this.lastAutoKey = liveKey(current); this.lastReview = Date.now();
			void (next === 'check' ? this.checkStep(true) : this.requestGuidance('review', true));
		}, liveDelay(this.config.get('pauseSeconds', 1.2), this.lastReview, Date.now(), !!this.lesson, this.typing.partial));
	}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this.view = view;
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		const nonce = randomBytes(24).toString('base64');
		const template = await readFile(join(media.fsPath, 'tutor.html'), 'utf8');
		const html = process.platform === 'win32' ? template.replaceAll('⌥⌘', 'Ctrl+Alt+').replaceAll('⌘R', 'Ctrl+Alt+R') : template;
		view.webview.html = html.replaceAll('{{cspSource}}', view.webview.cspSource).replaceAll('{{nonce}}', nonce)
			.replaceAll('{{style}}', view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'tutor.css')).toString())
			.replaceAll('{{script}}', view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'tutor.js')).toString());
		this.disposables.push(view.webview.onDidReceiveMessage((message: ViewMessage) => { void this.receive(message).catch(error => this.report(error)); }));
		this.refresh();
	}

	private async receive(message: ViewMessage): Promise<void> {
		if (!message || typeof message.command !== 'string' || (message.agent && message.agent !== (this.agents.tutor.active?.id ?? 'chatgpt'))) { return; }
		const value = typeof message.value === 'string' ? message.value.slice(0, 20000) : '';
		switch (message.command) {
			case 'ready': this.refresh(); break;
			case 'ask': if (value.trim()) { await this.ask(value); } break;
			case 'chat': if (value.trim()) { await this.chat(value); } break;
			case 'review': await this.requestGuidance('review'); break;
			case 'guide': await this.requestGuidance('guide'); break;
			case 'goal': await this.setGoal(value); break;
			case 'attach': await this.attach(); break;
			case 'removeContext': this.references = this.references.filter(item => item.name !== value); this.refresh(); break;
			case 'show': await this.showStep(); break;
			case 'check': await this.checkStep(); break;
			case 'skip': await this.skipStep(); break;
			case 'hint': await this.moreHint(); break;
			case 'stop': this.stop(); this.refresh(); break;
			case 'end': this.stop(); this.typing.clear(); this.lesson = undefined; this.notice = ''; workbench('margin.internal.clear'); this.refresh(); break;
			case 'live': await this.toggleLive(); break;
			case 'run': await this.run(); break;
			case 'dismissStarter': this.dismissStarter(); break;
			case 'tour': await this.tour(); break;
			case 'lab': await this.openLab(); break;
			case 'settings': this.showSettings = !this.showSettings; this.refresh(); break;
			case 'saveSettings': {
				const update = async (key: string, value: string | number | boolean) => {
					if (this.config.get(key) !== value) { await this.config.update(key, value, vscode.ConfigurationTarget.Global); }
				};
				if (message.model && this.agents.models.some(item => item.id === message.model)) { await this.agents.chooseModel(message.model); }
				if (message.effort && ['low', 'medium', 'high', 'xhigh'].includes(message.effort)) { await update('thinkingEffort', message.effort); }
				if (typeof message.typingHints === 'boolean') { await update('typingHints', message.typingHints); }
				if (typeof message.followCursor === 'boolean') { await update('followCursor', message.followCursor); }
				if (typeof message.pauseSeconds === 'number' && message.pauseSeconds >= 0.4 && message.pauseSeconds <= 30) { await update('pauseSeconds', message.pauseSeconds); }
				this.showSettings = false; this.refresh(); break;
			}
			case 'agents': workbench('margin.agents'); break;
			case 'chooseTutor': await this.agents.tutor.choose(); break;
			case 'login': workbench('margin.connect'); break;
			case 'reconnect': this.stop(); this.pi.reconnect(); break;
			case 'speak': this.speak(); break;
			case 'clearChat':
				if (this.chatting) { this.stop(); }
				this.history = []; this.error = ''; this.notice = '';
				clearTimeout(this.saveTimer);
				// A workspace update reaches the renderer before it reaches storage.
				// Wait for both before showing that the conversation was cleared.
				try {
					await this.saveSession();
					await vscode.commands.executeCommand('margin.internal.flushSession');
				} catch {
					this.error = vscode.l10n.t('Couldn’t confirm that the saved chat was cleared. It may reappear when you reopen this project.');
				}
				this.refresh();
				break;
			case 'openFolder': await vscode.commands.executeCommand('workbench.action.files.openFolder'); break;
		}
	}

	private saveSession(): Thenable<void> { return this.context.workspaceState.update('session', { history: this.history.slice(-40), references: this.references, lesson: this.lesson }); }
	private refresh(persistence: 'save' | 'debounce' = 'debounce'): void {
		if (this.disposed) { return; }
		// A reload can tear down the extension host before the timer runs.
		// Persist finished turns immediately, but batch typing and streaming.
		clearTimeout(this.saveTimer);
		if (persistence === 'save') { void this.saveSession(); }
		else { this.saveTimer = setTimeout(() => { void this.saveSession(); }, 800); }
		this.status.text = this.busy ? '$(loading~spin) Tutor' : this.live ? '$(lightbulb) Tutor' : '$(debug-pause) Tutor';
		this.status.tooltip = this.busy || (this.live ? vscode.l10n.t('Margo · Watching while you learn') : vscode.l10n.t('Margo · Live feedback paused'));
		const connection = this.agents.connection;
		const disconnected = connection.issue === 'unavailable';
		const state: PillState = this.busy ? 'thinking' : !this.live ? 'paused' : disconnected || (connection.ready && !connection.subscription) ? 'offline' : connection.subscription && this.goal ? 'watching' : 'idle';
		const checking = this.checking && !!this.busy;
		const followCursor = this.config.get('followCursor', true);
		const follow = this.live && followCursor;
		const quietUntil = Math.max(this.notesQuietUntil, this.quietUntil);
		const pillKey = state + String(checking) + String(follow) + quietUntil;
		if (pillKey !== this.lastPill) { this.lastPill = pillKey; workbench('margin.internal.status', { state, checking, follow, quietUntil }); }
		const doc = this.editor?.document;
		const lesson = this.lesson?.uri === doc?.uri.toString() ? this.lesson : undefined;
		const liveStatus = !this.live ? vscode.l10n.t('Live help paused') : !doc || doc.isClosed ? vscode.l10n.t('Open a source file for live feedback.')
			: disconnected ? vscode.l10n.t('Margo is offline. Reconnect for lessons and reviews.')
			: !connection.subscription ? (this.config.get('typingHints', true) ? vscode.l10n.t('Local hints are on. Choose a model for reviews.') : vscode.l10n.t('Choose a model to start automatic reviews.'))
				: this.agents.connection.tutorIssue ? vscode.l10n.t('Reviews paused. Check Notifications for help.')
				: !vscode.workspace.isTrusted ? vscode.l10n.t('Local hints are on. Automatic reviews pause in Restricted Mode.')
				: this.goal || this.lesson ? vscode.l10n.t('Watching your code. I’ll review it when you pause.')
					: this.config.get('typingHints', true) ? vscode.l10n.t('Local hints as you type. Set a goal for deeper reviews.')
						: vscode.l10n.t('Set a goal to start automatic reviews.');
		void this.view?.webview.postMessage({ type: 'state', goal: this.goal, starter: this.starter?.uri === doc?.uri.toString() ? this.starter : undefined, live: this.live, busy: this.busy, error: this.error, notice: this.notice,
			trusted: vscode.workspace.isTrusted, reduceMotion: vscode.workspace.getConfiguration('workbench').get('reduceMotion') === 'on',
			file: doc ? basename(doc.fileName) : '', language: doc?.languageId || '', feedback: this.typing.current,
			guideUnavailable: this.guideUnavailable(), chatting: this.chatting,
			liveStatus: this.liveStatus || liveStatus,
			lesson: lesson && { title: lesson.title, steps: lesson.steps, index: lesson.index, stale: lesson.stale }, observation: this.observation, history: this.history, references: this.references.map(item => item.name),
			settings: this.showSettings, agent: this.agents.tutor.active?.id ?? 'chatgpt', tutorLabel: this.agents.tutor.label, connection: { ...connection, models: this.agents.models },
			model: this.agents.model, effort: this.config.get('thinkingEffort'), running: !!this.task,
			typingHints: this.config.get('typingHints', true), followCursor, pauseSeconds: this.config.get('pauseSeconds', 1.2)
		});
	}

	private async setGoal(value?: string): Promise<void> {
		const next = value ?? await vscode.window.showInputBox({ title: vscode.l10n.t('What are you learning?'), prompt: vscode.l10n.t('Describe the assignment or the result you want to build.'), value: this.goal, ignoreFocusOut: true });
		if (next === undefined) { return; }
		this.stop(); this.typing.clear(); this.suggestCache = undefined; this.dismissStarter(); this.goal = next.trim().slice(0, 20000); this.lesson = undefined; this.observation = undefined; this.notice = ''; this.error = '';
		this.lastAutoKey = ''; this.quietUntil = 0;
		await this.context.workspaceState.update(this.goalKey, this.goal); workbench('margin.internal.clear'); this.open(); this.refresh(); this.scheduleReview();
	}
	private async toggleLive(): Promise<void> { await this.config.update('live', !this.live, vscode.ConfigurationTarget.Global); this.refresh(); }

	/** The Clicky-style way in: say what you want to do; the answer arrives beside the line, step by step. */
	private async ask(value?: string): Promise<void> {
		if (!this.agents.subscription) {
			this.connectActive(); return;
		}
		const typed = value ?? await vscode.window.showInputBox({
			title: vscode.l10n.t('Ask Margo'),
			placeHolder: vscode.l10n.t('What do you want to do? e.g. add “nice” to the end of the input'),
			prompt: vscode.l10n.t('Margo points to the line and shows you what to write, one step at a time.'),
			ignoreFocusOut: true
		});
		const question = typed?.trim().slice(0, 2000);
		if (!question) { return; }
		const issue = this.guideUnavailable();
		if (issue) { this.report(new Error(issue)); return; }
		if (!this.goal) { this.goal = question; await this.context.workspaceState.update(this.goalKey, this.goal); this.quietUntil = 0; }
		this.history.push({ role: 'user', text: question }); this.history = this.history.slice(-40);
		await this.requestGuidance('guide', false, question);
	}

	private async attach(): Promise<void> {
		const uris = await vscode.window.showOpenDialog({ canSelectMany: true, title: vscode.l10n.t('Attach assignment or reference text'), filters: { 'Text and source files': ['txt', 'md', 'json', 'py', 'ts', 'js', 'swift', 'html', 'css', 'c', 'cpp', 'rs', 'go'] } });
		for (const uri of uris || []) {
			if (this.references.length >= 6) { this.notice = vscode.l10n.t('You can attach up to six reference files.'); break; }
			const stat = await vscode.workspace.fs.stat(uri);
			if (stat.size > 200000) { this.notice = vscode.l10n.t('{0} is too large. Attach a text file under 200 KB.', basename(uri.fsPath)); continue; }
			const text = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
			this.references = this.references.filter(item => item.name !== basename(uri.fsPath));
			this.references.push({ name: basename(uri.fsPath), text: text.slice(0, 16000) });
		}
		this.refresh();
	}

	private conversationContext() {
		return {
			assignment: this.goal, references: this.references,
			history: this.history.slice(-8).map(({ role, text }) => ({ role, text })),
			model: this.agents.model, effort: this.config.get('thinkingEffort')
		};
	}

	private chatContext(): object {
		const editor = this.sourceEditor(this.editor);
		if (!editor) { return this.conversationContext(); }
		const doc = editor.document;
		const length = doc.offsetAt(doc.lineAt(doc.lineCount - 1).range.end);
		// Leave room for line numbers in the harness. Bound by characters as
		// well as lines so one minified line or Select All cannot defeat it.
		if (length + doc.lineCount * (String(doc.lineCount).length + 2) <= 90000) { return this.snapshot().context; }
		const cursor = editor.selection.active;
		const offset = doc.offsetAt(cursor);
		const start = new vscode.Position(Math.max(0, cursor.line - 100), 0);
		const end = doc.lineAt(Math.min(doc.lineCount - 1, cursor.line + 100)).range.end;
		const range = new vscode.Range(doc.positionAt(Math.max(doc.offsetAt(start), offset - 6000)),
			doc.positionAt(Math.min(doc.offsetAt(end), offset + 6000)));
		const selection = range.intersection(editor.selection);
		this.notice = vscode.l10n.t('Large file. Tutor sees an excerpt around line {0} of {1}.', cursor.line + 1, basename(doc.fileName));
		return {
			...this.conversationContext(), filename: basename(doc.fileName), language: doc.languageId, documentVersion: doc.version,
			code: doc.getText(range), selection: selection ? doc.getText(selection) : '',
			excerpt: { startLine: range.start.line + 1, startColumn: range.start.character + 1, cursorLine: cursor.line + 1 }
		};
	}

	private guideUnavailable(): string | undefined {
		const doc = this.sourceEditor(this.editor)?.document;
		if (!doc) { return vscode.l10n.t('Open a source file for a walkthrough, or choose Chat to ask a question.'); }
		if (doc.offsetAt(doc.lineAt(doc.lineCount - 1).range.end) > 90000) {
			return vscode.l10n.t('Choose Chat to ask about the code near your cursor, or open a smaller file for a walkthrough.');
		}
		return undefined;
	}

	private snapshot(): { editor: vscode.TextEditor; code: string; version: number; uri: string; context: object } {
		const editor = this.sourceEditor(this.editor);
		const issue = this.guideUnavailable();
		if (!editor || issue) { throw new Error(issue); }
		const doc = editor.document;
		const code = doc.getText();
		return { editor, code, version: doc.version, uri: doc.uri.toString(), context: {
			...this.conversationContext(), filename: basename(doc.fileName), language: doc.languageId, code,
			documentVersion: doc.version, selection: doc.getText(editor.selection),
			editedLine: this.typing.line === undefined ? undefined : this.typing.line + 1,
			diagnostics: vscode.languages.getDiagnostics(doc.uri).slice(0, 30).map(item => ({ line: item.range.start.line + 1, endLine: item.range.end.line + 1, message: item.message, severity: item.severity, source: item.source })),
			run: this.runEvidence?.uri === doc.uri.toString() ? this.runEvidence : undefined
		} };
	}
	private isCurrent(snapshot: { uri: string; version: number }, controller: AbortController): boolean {
		return !controller.signal.aborted && this.controller === controller && this.editor?.document.uri.toString() === snapshot.uri && this.editor.document.version === snapshot.version;
	}
	private report(error: unknown): void {
		if (error instanceof Error && error.message === 'cancelled') { return; }
		this.error = error instanceof Error ? (error.message === 'fetch failed' ? vscode.l10n.t('Couldn’t reach the selected model. Check its connection in Usage.') : error.message) : String(error);
		this.refresh(); workbench('margin.internal.settle', {});
	}

	private async requestGuidance(kind: 'review' | 'guide', automatic = false, question = ''): Promise<void> {
		if (!this.agents.subscription) { if (!automatic) { this.connectActive(); } return; }
		if (!automatic) { this.dismissStarter(); }
		this.stop(!automatic); this.error = ''; this.notice = '';
		if (!automatic) { this.typing.clear(); this.quietUntil = 0; workbench('margin.internal.clear'); }
		const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot();
			this.checking = automatic;
			this.busy = kind === 'guide' ? vscode.l10n.t('Working out the steps…') : vscode.l10n.t('Looking at your code…'); this.refresh();
			const text = await this.agents.prompt({ ...snapshot.context, kind, format: 'guidance', automatic, question }, controller.signal);
			if (!this.isCurrent(snapshot, controller)) { return; }
			const result = parseGuidance(text);
			const steps = result.steps.map(step => anchorStep(step, snapshot.code)).filter((step): step is GuideStep => !!step);
			if (!steps.length) {
				this.notice = result.reason || vscode.l10n.t('No precise next step was found. Ask a question or describe your goal.');
				this.observation = undefined; this.lesson = undefined; workbench('margin.internal.settle', { dismiss: true });
			}
			else if (kind === 'guide') { this.observation = undefined; this.lesson = { title: result.title, steps, index: 0, uri: snapshot.uri, version: snapshot.version, code: snapshot.code, stale: false }; }
			else { this.observation = steps[0]; }
			if (steps.length && (!automatic || steps[0].target === 'code')) { await this.showStep(!automatic); }
			else if (steps.length) { workbench('margin.internal.settle', {}); }
		} catch (error) { if (!controller.signal.aborted) { this.report(error); } }
		finally { if (this.controller === controller) { this.busy = ''; this.controller = undefined; this.refresh(); } }
	}

	private async showStep(reveal = true, restoring = false): Promise<void> {
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		if (!step) { return; }
		if (this.lesson?.stale && !restoring) { this.notice = vscode.l10n.t('Your code changed. Check your change to update this step.'); this.refresh(); return; }
		if (step.target === 'code') {
			const doc = this.editor?.document;
			if (!doc || (this.lesson && this.lesson.uri !== doc.uri.toString())) { this.notice = vscode.l10n.t('Return to the file for this lesson.'); this.refresh(); return; }
			const version = doc.version;
			let anchored = anchorStep(step, doc.getText());
			let position = this.editor?.selection.active;
			let match = position && (restoring || position.line === (anchored?.line ?? 0) - 1) ? stepAt(doc, position, anchored ?? step) : undefined;
			// Monaco can restore the selection after the active-editor event. Only trust
			// a partial example on the exact tracked line when its old quote disappeared.
			if (restoring && !anchored && !match?.matched && step.line >= 1 && step.line <= doc.lineCount) {
				position = doc.lineAt(step.line - 1).range.end;
				match = stepAt(doc, position, step);
			}
			if (restoring && !anchored && match && match.matched >= Math.min(3, match.total) && position?.line === step.line - 1) {
				anchored = { ...step, endLine: step.line };
			}
			if (!anchored) {
				if (!restoring) { this.notice = vscode.l10n.t('That line moved. Check your change to refresh the guidance.'); this.refresh(); }
				return;
			}
			step.line = anchored.line; step.endLine = anchored.endLine;
			this.typing.clear(); this.cancelSuggestion(); this.suggestCache = undefined;
			await vscode.commands.executeCommand('margin.internal.annotate', { ...anchored, uri: doc.uri.toString(), version: doc.version, mode: this.lesson ? 'guide' : 'watch', reveal, compact: !reveal, stepIndex: this.lesson?.index, stepCount: this.lesson?.steps.length });
			if (position && match?.matched && this.canWatch && this.editor?.document === doc && doc.version === version &&
				this.currentStep() === step && this.config.get('typingHints', true)) {
				this.typing.restore(doc, position, match);
				this.scheduleReview();
			}
		} else if (reveal) {
			// The model has finished. Release the composer while the learner decides
			// whether to click, skip the step, or ask another question.
			void this.pointAtControl(step).catch(error => this.report(error));
		} else {
			// Automatic flow: keep the learner in the editor. The card morphs to describe the control step;
			// a finished run completes a terminal step, and Show me still spotlights the actual control.
			const doc = this.editor?.document;
			if (!doc || !this.editor) { return; }
			const previous = this.lesson && this.lesson.index > 0 ? this.lesson.steps[this.lesson.index - 1] : undefined;
			const anchored = previous?.target === 'code' ? anchorStep(previous, doc.getText()) : undefined;
			const line = anchored?.line || Math.max(1, this.editor.selection.active.line + 1);
			const runKey = process.platform === 'win32' ? 'Ctrl+Alt+R' : '⌘R';
			const instruction = step.action.replace(/⌘\s*R|command-?r|cmd-?r/gi, runKey);
			const mentionsRun = /ctrl\+alt\+r|⌘\s*R|command-?r|cmd-?r/i.test(step.action);
			const action = (step.target === 'terminal' || step.target === 'debug') && !mentionsRun ? vscode.l10n.t('{0} Press {1} to run this file.', instruction, runKey) : instruction;
			await vscode.commands.executeCommand('margin.internal.annotate', { uri: doc.uri.toString(), version: doc.version, line, endLine: line, title: step.title, explanation: step.explanation, action, code: '', quote: '', mode: this.lesson ? 'guide' : 'watch', reveal: false, compact: true, stepIndex: this.lesson?.index, stepCount: this.lesson?.steps.length });
		}
	}

	private async pointAtControl(step: GuideStep): Promise<void> {
		const lesson = this.lesson;
		const result = await vscode.commands.executeCommand<string>('margin.internal.pointAt', { ...step, stepIndex: lesson?.index ?? 0, stepCount: lesson?.steps.length ?? 1 });
		if (this.disposed || lesson !== this.lesson || (lesson ? lesson.steps[lesson.index] : this.observation) !== step) { return; }
		if (result === 'clicked' && lesson) { await this.advance(vscode.l10n.t('You clicked the highlighted control.')); }
		else if (result === 'unavailable') { this.notice = vscode.l10n.t('That control is currently hidden. Open it through the View menu, then try Show me again.'); this.refresh(); }
	}

	private async checkStep(automatic = false, afterRun = false): Promise<void> {
		if (!this.agents.subscription) { if (!automatic) { this.connectActive(); } return; }
		const lesson = this.lesson;
		if (!lesson) { await this.requestGuidance('review', automatic); return; }
		const step = lesson.steps[lesson.index];
		if (step.target !== 'code' && !afterRun) { await this.showStep(); return; }
		this.stop(); this.error = ''; const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot();
			if (snapshot.uri !== lesson.uri) { throw new Error(vscode.l10n.t('Open the lesson’s source file before checking your change.')); }
			if (step.check === 'run' && (!this.runEvidence?.finishedAt || this.runEvidence.uri !== snapshot.uri || this.runEvidence.documentVersion !== snapshot.version)) { throw new Error(vscode.l10n.t('Run this version of the file first, then check the result.')); }
			this.checking = true;
			this.busy = vscode.l10n.t('Checking your change…'); this.refresh();
			const text = await this.agents.prompt({ ...snapshot.context, kind: 'check', format: 'guidance', previousStep: step, previousCode: lesson.code, automatic }, controller.signal);
			if (!this.isCurrent(snapshot, controller) || this.lesson !== lesson) { return; }
			const result = parseGuidance(text);
			lesson.version = snapshot.version; lesson.code = snapshot.code; lesson.stale = false;
			if (result.completed) { await this.advance(result.reason, automatic); }
			else {
				const revised = result.steps.map(item => anchorStep(item, snapshot.code)).find(item => !!item);
				if (revised) { lesson.steps[lesson.index] = revised; }
				this.notice = result.reason || vscode.l10n.t('Keep working on this step.'); await this.showStep(!automatic);
			}
		} catch (error) { if (!controller.signal.aborted) { this.report(error); } }
		finally { if (this.controller === controller) { this.busy = ''; this.controller = undefined; this.refresh(); workbench('margin.internal.settle', {}); } }
	}
	private async advance(reason: string, automatic = false): Promise<void> {
		if (!this.lesson) { return; }
		this.typing.clear(); this.suggestCache = undefined;
		this.lesson.index++; this.notice = reason;
		if (this.lesson.index >= this.lesson.steps.length) {
			this.history.push({ role: 'assistant', text: vscode.l10n.t('This lesson is complete. {0}', reason) });
			this.lesson = undefined;
			const doc = this.editor?.document;
			if (doc && this.editor) {
				await vscode.commands.executeCommand('margin.internal.annotate', { uri: doc.uri.toString(), version: doc.version, line: Math.max(1, this.editor.selection.active.line + 1), endLine: Math.max(1, this.editor.selection.active.line + 1), title: vscode.l10n.t('You worked through every step'), explanation: reason, action: vscode.l10n.t('Keep going. Ask me again whenever you want the next thing.'), code: '', quote: '', mode: 'watch', compact: true, reveal: false, success: true });
			} else { workbench('margin.internal.clear'); }
		} else {
			const doc = this.editor?.document;
			if (doc) { this.lesson.code = doc.getText(); this.lesson.version = doc.version; this.lesson.stale = false; }
			this.refresh();
			// After an automatic check the card morphs in place; after a click or skip the next control is spotlighted at once.
			await this.showStep(!automatic);
		}
		this.refresh();
	}
	private async skipStep(): Promise<void> {
		if (!this.lesson) { return; }
		this.stop(); this.error = '';
		if (this.lesson.steps[this.lesson.index]?.target !== 'code') { workbench('margin.internal.clear'); }
		await this.advance(vscode.l10n.t('Skipped that step.'), false);
	}
	private async moreHint(): Promise<void> {
		if (!this.agents.subscription) { this.connectActive(); return; }
		if (this.lesson?.stale) { await this.checkStep(); return; }
		this.stop();
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		if (!step) { await this.requestGuidance('review'); return; }
		if (step.hint) { step.action = step.hint; step.hint = ''; await this.showStep(false); this.refresh(); return; }
		this.stop(); this.error = ''; const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot(); this.busy = vscode.l10n.t('Finding a more specific hint…'); this.refresh();
			const text = await this.agents.prompt({ ...snapshot.context, kind: 'hint', format: 'guidance', previousStep: step }, controller.signal);
			if (!this.isCurrent(snapshot, controller)) { return; }
			const revised = parseGuidance(text).steps.map(item => anchorStep(item, snapshot.code)).find(item => !!item);
			if (revised) { if (this.lesson) { this.lesson.steps[this.lesson.index] = revised; } else { this.observation = revised; } await this.showStep(false); }
		} catch (error) { if (!controller.signal.aborted) { this.report(error); } }
		finally { if (this.controller === controller) { this.busy = ''; this.controller = undefined; this.refresh(); } }
	}

	/**
	 * Suggestions while typing, the way a guide standing beside you says "now write this".
	 * The current step's code appears as ghost text on its line instantly; otherwise a fast
	 * selected model proposes the next few characters toward the goal. Tab accepts; typing ignores.
	 */
	private async inlineSuggestions(document: vscode.TextDocument, position: vscode.Position, context: vscode.InlineCompletionContext, token: vscode.CancellationToken): Promise<vscode.InlineCompletionItem[] | undefined> {
		if (!this.config.get('inlineSuggestions', true) || !this.canWatch || token.isCancellationRequested || document !== this.editor?.document || this.editor.selections.length > 1) { return; }
		this.cancelSuggestion();
		const item = (text: string) => [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
		const step = this.currentStep();
		if (this.lesson && step?.target !== 'code') { return; }
		const match = stepAt(document, position, step);
		if (match) { return match.remaining ? item(match.remaining) : undefined; }
		const lineText = document.lineAt(position.line).text;
		if (!this.agents.subscription || !this.agents.ready || !vscode.workspace.isTrusted || this.agents.connection.tutorIssue || !this.goal.trim() || this.busy || lineText.slice(position.character).trim() ||
			document.offsetAt(document.lineAt(document.lineCount - 1).range.end) > 90000) { return; }
		const version = document.version;
		const key = JSON.stringify([document.uri.toString(), version, position.line, position.character]);
		if (this.suggestCache?.key === key) { return this.suggestCache.text ? item(this.suggestCache.text) : undefined; }
		const controller = new AbortController();
		this.suggestion = controller;
		const current = () => !controller.signal.aborted && this.suggestion === controller && this.canWatch && document === this.editor?.document && document.version === version;
		const cancel = token.onCancellationRequested(() => controller.abort());
		const timer = setTimeout(() => controller.abort(), 12000);
		try {
			const pause = context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic ? 300 : 0;
			const wait = Math.max(pause, 1200 - (Date.now() - this.lastSuggestAt));
			if (wait > 0) { await delay(wait, undefined, { signal: controller.signal }); }
			if (!current()) { return; }
			this.lastSuggestAt = Date.now();
			const from = new vscode.Position(Math.max(0, position.line - 80), 0);
			const to = document.lineAt(Math.min(document.lineCount - 1, position.line + 30)).range.end;
			const text = await this.agents.prompt({
				kind: 'complete', format: 'complete', assignment: this.goal, language: document.languageId, filename: basename(document.fileName),
				before: document.getText(new vscode.Range(from, position)), after: document.getText(new vscode.Range(position, to)),
				step: step ? { title: step.title, action: step.action, code: step.code } : undefined,
				model: this.config.get('suggestModel', ''), effort: 'low'
			}, controller.signal);
			if (!current()) { return; }
			const cleaned = cleanCompletion(text, lineText.slice(0, position.character));
			this.suggestCache = { key, text: cleaned };
			return cleaned ? item(cleaned) : undefined;
		} catch (error) {
			if (!controller.signal.aborted) { this.log.warn('suggest: ' + (error instanceof Error ? error.message : String(error))); }
			return;
		} finally {
			if (this.suggestion === controller) { this.suggestion = undefined; }
			clearTimeout(timer); cancel.dispose();
		}
	}

	private async chat(question: string): Promise<void> {
		if (!this.agents.subscription) { this.connectActive(); return; }
		this.open(); this.stop(); this.error = ''; this.notice = '';
		const controller = new AbortController(); this.controller = controller; this.chatting = true;
		try {
			const context = this.chatContext();
			this.history.push({ role: 'user', text: question });
			const reply: ChatMessage = { role: 'assistant', text: '' };
			this.history = this.history.slice(-40); this.busy = vscode.l10n.t('Margo is thinking…'); this.refresh();
			const update = (text: string) => {
				if (this.controller !== controller || controller.signal.aborted) { return; }
				reply.text = text;
				if (this.history.at(-1) !== reply && text.trim()) {
					this.history.push(reply); this.history = this.history.slice(-40);
				}
			};
			const response = await this.agents.prompt({ ...context, kind: 'chat', question }, controller.signal, delta => {
				update(reply.text + delta);
				if (this.controller === controller) { this.refresh(); }
			});
			if (!response.trim()) { throw new Error(vscode.l10n.t('Margo didn’t receive a reply. Try asking again.')); }
			update(response);
		} catch (error) { if (!controller.signal.aborted) { this.report(error); } }
		finally { if (this.controller === controller) { this.chatting = false; this.busy = ''; this.controller = undefined; this.refresh('save'); } }
	}

	private closeOutputPipe(): void {
		this.outputPipe?.close();
		this.outputPipe = undefined;
	}

	private async run(): Promise<void> {
		if (this.task) { this.stopping = true; this.task.terminate(); return; }
		if (this.launching) { return; }
		if (!vscode.workspace.isTrusted) {
			workbench('margin.internal.runStatus', { state: 'restricted' });
			await vscode.commands.executeCommand('workbench.trust.manage');
			return;
		}
		const editor = this.editor;
		if (!editor || editor.document.isClosed) { workbench('margin.internal.runStatus', { state: 'missing' }); return; }
		this.launching = true;
		try {
			await this.launch(editor);
		} catch {
			this.closeOutputPipe();
			workbench('margin.internal.runStatus', { state: 'failed', file: basename(editor.document.fileName) });
			this.notice = vscode.l10n.t('Run didn’t start. Check the terminal and your language tools.');
			this.refresh();
		} finally { this.launching = false; }
	}

	private async launch(editor: vscode.TextEditor): Promise<void> {
		if (!await editor.document.save()) { workbench('margin.internal.runStatus', { state: 'unsaved' }); return; }
		if (editor.document.isClosed) { return; }
		const doc = editor.document;
		if (doc.languageId === 'html' && doc.uri.scheme === 'file') {
			const opened = await vscode.env.openExternal(doc.uri);
			workbench('margin.internal.runStatus', { state: opened ? 'finished' : 'failed', file: basename(doc.fileName) });
			this.notice = opened ? vscode.l10n.t('Opened in your browser. Save your edits and refresh the page.') : vscode.l10n.t('Couldn’t open the page. Open the file in your browser.');
			this.refresh(); return;
		}
		const file = quoteShell(doc.uri.fsPath);
		const node = quoteShell(this.pi.node);
		const executable = quoteShell(join(this.context.globalStorageUri.fsPath, 'program-' + Date.now()));
		const commands: Record<string, string> = {
			javascript: `${node} ${file}`, typescript: `${node} --experimental-strip-types ${file}`,
			python: `python3 -u ${file}`, swift: `swift ${file}`, shellscript: `zsh ${file}`, ruby: `ruby ${file}`,
			go: `go run ${file}`, rust: `rustc ${file} -o ${executable} && ${executable}`,
			c: `clang ${file} -o ${executable} && ${executable}`, cpp: `clang++ -std=c++20 ${file} -o ${executable} && ${executable}`, java: `java ${file}`
		};
		const command = commands[doc.languageId];
		if (!command) { workbench('margin.internal.runStatus', { state: 'unsupported' }); await vscode.commands.executeCommand('workbench.action.tasks.runTask'); return; }
		await mkdir(this.context.globalStorageUri.fsPath, { recursive: true });
		const cwd = dirname(doc.uri.fsPath);
		let execution: vscode.ProcessExecution | vscode.ShellExecution;
		const evidence = { uri: doc.uri.toString(), documentVersion: doc.version, output: '' };
		if (process.platform === 'win32') {
			const id = randomBytes(16).toString('hex');
			const pipe = '\\\\.\\pipe\\margin-run-' + id;
			const server = this.outputPipe = createServer(socket => {
				socket.setEncoding('utf8');
				socket.setTimeout(1500, () => socket.destroy());
				socket.on('error', () => socket.destroy());
				socket.on('data', chunk => { evidence.output = (evidence.output + chunk).slice(-12000); });
			});
			await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(pipe, ok); });
			execution = new vscode.ProcessExecution(this.pi.node, [join(this.resources, 'Harness/run-windows.cjs'),
				doc.languageId, doc.uri.fsPath, join(this.context.globalStorageUri.fsPath, id + '.exe'), pipe], { cwd });
		} else {
			execution = new vscode.ShellExecution(command, { cwd });
		}
		const task = new vscode.Task({ type: 'margin', file: doc.uri.toString() }, vscode.TaskScope.Workspace, vscode.l10n.t('Run {0}', basename(doc.fileName)), 'Margin', execution);
		task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, focus: true, clear: true,
			echo: process.platform !== 'win32' && this.starter?.uri !== doc.uri.toString(), showReuseMessage: false };
		this.runEvidence = evidence;
		this.runCommand = process.platform === 'win32' ? '' : command;
		this.task = await vscode.tasks.executeTask(task);
		workbench('margin.internal.runStatus', { state: 'started' }); this.refresh();
	}

	private speak(text?: string): void {
		this.voice?.kill();
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		const narration = text || (step ? `${step.title}. ${step.explanation} ${step.action}` : this.history.filter(item => item.role === 'assistant').at(-1)?.text);
		if (!narration) { return; }
		const windows = process.platform === 'win32';
		const child = spawn(join(this.resources, windows ? 'Runtime/MarginDesktop.exe' : 'MarginVoice'), windows ? ['speak'] : [], { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
		this.voice = child;
		child.on('error', () => this.report(new Error(vscode.l10n.t('Voice narration could not start.'))));
		child.stdin?.on('error', () => child.kill());
		child.stdin?.end(narration.slice(0, 6000));
	}

	private async openLab(): Promise<void> {
		// globalStorageUri may use vscode-userdata; a runnable project needs a file URI.
		const folder = vscode.Uri.file(join(this.context.globalStorageUri.fsPath, 'Lab 8-2'));
		await mkdir(folder.fsPath, { recursive: true });
		await cp(join(this.resources, 'Samples', 'Lab 8-2'), folder.fsPath, { recursive: true, force: false, errorOnExist: false });
		if (!vscode.workspace.getWorkspaceFolder(folder)) {
			await this.context.globalState.update('pendingLab', true);
			await vscode.commands.executeCommand('vscode.openFolder', folder, { forceReuseWindow: true });
			return;
		}
		const story = await readFile(join(folder.fsPath, 'ch08_textFile.txt'), 'utf8');
		this.references = [{ name: 'ch08_textFile.txt', text: story }];
		await this.setGoal(labGoal);
		const doc = await vscode.workspace.openTextDocument(vscode.Uri.joinPath(folder, 'yo.py'));
		this.editor = await vscode.window.showTextDocument(doc); this.refresh();
	}

	private async tour(): Promise<void> {
		this.open(); this.stop(); this.typing.clear(); this.error = ''; this.notice = '';
		const make = (target: GuideStep['target'], title: string, explanation: string, action: string): GuideStep => ({ target, title, explanation, action, code: '', line: 0, endLine: 0, quote: '', check: 'click' });
		this.lesson = { title: vscode.l10n.t('Find your way around'), index: 0, uri: this.editor?.document.uri.toString() || '', version: 0, code: '', stale: false, steps: [
			make('explorer', vscode.l10n.t('Your project files'), vscode.l10n.t('Files shows or hides the Explorer. Open a file there to start editing.'), vscode.l10n.t('Click Files in the toolbar.')),
			make('problems', vscode.l10n.t('Understand an error'), vscode.l10n.t('Problems collects diagnostics from language extensions. Clicking an error takes you to its source line.'), vscode.l10n.t('Click the Problems tab.')),
			make('terminal', vscode.l10n.t('Run and inspect'), vscode.l10n.t('The integrated terminal runs your program and accepts input. Ask Margo to help you understand the output.'), vscode.l10n.t('Click the Terminal tab.')),
			make('extensions', vscode.l10n.t('Make it your workspace'), vscode.l10n.t('Find language tools, themes, and debuggers for your project.'), vscode.l10n.t('Click Extensions in the toolbar.'))
		] };
		this.refresh(); await this.showStep();
	}
	dispose(): void { this.disposed = true; clearTimeout(this.saveTimer); void this.saveSession(); this.stop(); this.closeOutputPipe(); this.voice?.kill(); for (const disposable of this.disposables) { disposable.dispose(); } }
}

export function activate(context: vscode.ExtensionContext): void {
	context.subscriptions.push(new Tutor(context));
	// Feeds the top bar's activity meters (UI only; no tutor logic depends on it).
	context.subscriptions.push(startVitals(vitals => workbench('margin.internal.vitals', vitals), context.extensionPath));
}
