/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { join, dirname, basename } from 'node:path';
import { readFile, mkdir, cp } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import { PiClient } from './piClient';
import { GuideStep, anchorStep, parseGuidance, quoteShell } from './guidance';
import { LiveContext, liveAction, liveDelay, liveKey } from './live';
import { cleanCompletion, stepCompletion } from './suggest';

interface Lesson { title: string; steps: GuideStep[]; index: number; uri: string; version: number; code: string; stale: boolean }
interface ChatMessage { role: 'user' | 'assistant'; text: string }
interface RunEvidence { uri: string; documentVersion: number; exitCode?: number; output: string; finishedAt?: string }
interface ViewMessage { command: string; value?: string; model?: string; effort?: string }
type PillState = 'idle' | 'watching' | 'thinking' | 'paused' | 'offline';
const labGoal = 'Lab 8-2: Read ch08_textFile.txt once. Calculate the total lines and average number of words per line. Also calculate average words per sentence. Explain your definition of a sentence. Use the actual file counts, not illustrative numbers. Print a heading identifying the input file.';

/** Internal workbench commands are optional at runtime; a missing one must never break tutoring. */
function workbench(command: string, ...args: unknown[]): void {
	void vscode.commands.executeCommand(command, ...args).then(undefined, () => { /* Core companion unavailable in this host. */ });
}

class Tutor implements vscode.WebviewViewProvider, vscode.Disposable {
	private readonly disposables: vscode.Disposable[] = [];
	private readonly pi: PiClient;
	private readonly status: vscode.StatusBarItem;
	private readonly log = vscode.window.createOutputChannel('Margin Tutor', { log: true });
	private view?: vscode.WebviewView;
	private editor?: vscode.TextEditor;
	private controller?: AbortController;
	private timer?: ReturnType<typeof setTimeout>;
	private saveTimer?: ReturnType<typeof setTimeout>;
	private voice?: ChildProcess;
	private task?: vscode.TaskExecution;
	private runCommand = '';
	private lastReview = 0;
	private lastAutoKey = '';
	private lastPill = '';
	private lastSuggestAt = 0;
	private suggestCache?: { key: string; text: string };
	private quietUntil = 0;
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
	private readonly resources: string;

	constructor(private readonly context: vscode.ExtensionContext) {
		this.resources = join(context.extensionPath, 'resources');
		this.goal = context.workspaceState.get('goal', '');
		const saved = context.workspaceState.get<{ history: ChatMessage[]; references: { name: string; text: string }[]; lesson?: Lesson }>('session');
		this.history = saved?.history || []; this.references = saved?.references || []; this.lesson = saved?.lesson;
		if (this.lesson) { for (const step of this.lesson.steps) { step.code = typeof step.code === 'string' ? step.code : ''; } }
		this.editor = vscode.window.activeTextEditor;
		if (this.lesson && this.editor?.document.uri.toString() === this.lesson.uri) { this.lesson.stale = this.lesson.code !== this.editor.document.getText(); this.lesson.version = this.editor.document.version; }
		this.pi = new PiClient(this.resources, join(context.globalStorageUri.fsPath, 'Pi'));
		this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
		this.status.command = 'margin.open'; this.status.show();
		this.disposables.push(this.pi, this.status, this.log, this.pi.onDidChange(() => { this.refresh(); this.scheduleReview(); }));
		const command = (id: string, handler: (...args: unknown[]) => unknown) => this.disposables.push(vscode.commands.registerCommand(id, handler));
		command('margin.open', () => this.open());
		command('margin.ask', () => this.ask());
		command('margin.review', () => this.requestGuidance('review'));
		command('margin.guide', () => this.requestGuidance('guide'));
		command('margin.checkStep', () => this.checkStep());
		command('margin.skipStep', () => this.skipStep());
		command('margin.moreHint', () => this.moreHint());
		command('margin.dismissHint', () => { this.quietUntil = Date.now() + 60000; this.stop(); this.observation = undefined; this.liveStatus = vscode.l10n.t('Hint dismissed · giving you a minute to work'); this.refresh(); });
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
			vscode.window.onDidChangeActiveTextEditor(editor => {
				if (editor && editor.document.uri.scheme !== 'output') {
					if (this.editor?.document.uri.toString() !== editor.document.uri.toString()) { this.stop(); this.observation = undefined; this.quietUntil = 0; }
					this.editor = editor;
					if (this.lesson?.uri === editor.document.uri.toString()) { this.lesson.stale = this.lesson.code !== editor.document.getText(); this.lesson.version = editor.document.version; }
					this.refresh(); this.scheduleReview();
				}
			}),
			vscode.workspace.onDidChangeTextDocument(event => {
				if (event.document.uri.toString() !== this.editor?.document.uri.toString() || !event.contentChanges.length) { return; }
				// The in-editor card stays and tracks the line; the next check confirms or replaces it.
				this.stop();
				if (this.lesson?.uri === event.document.uri.toString() && this.lesson.steps[this.lesson.index]?.target === 'code') { this.lesson.stale = true; }
				this.refresh(); this.scheduleReview();
			}),
			vscode.languages.onDidChangeDiagnostics(event => {
				if (event.uris.some(uri => uri.toString() === this.editor?.document.uri.toString())) { this.refresh(); this.scheduleReview(); }
			}),
			vscode.window.onDidChangeWindowState(state => { if (!state.focused) { this.stop(); } else { this.scheduleReview(); } }),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('margin')) { if (!this.live) { this.stop(); workbench('margin.internal.clear'); } this.refresh(); this.scheduleReview(); }
				else if (event.affectsConfiguration('workbench.reduceMotion')) { this.refresh(); }
			}),
			vscode.tasks.onDidEndTaskProcess(event => {
				if (event.execution !== this.task || !this.runEvidence) { return; }
				this.runEvidence.exitCode = event.exitCode; this.runEvidence.finishedAt = new Date().toISOString();
				this.task = undefined;
				this.notice = vscode.l10n.t('Run finished with exit code {0}.', String(event.exitCode ?? 'unknown'));
				this.refresh();
				// A finished run of the lesson's file is evidence for whatever the current step asks, so check it now.
				if (this.lesson && this.lesson.uri === this.runEvidence.uri && this.lesson.steps[this.lesson.index]) {
					void this.checkStep(true, true).catch(error => this.report(error));
					return;
				}
				this.scheduleReview();
			}),
			vscode.window.onDidStartTerminalShellExecution(event => {
				if (!this.runCommand || event.execution.commandLine.value !== this.runCommand) { return; }
				const evidence = this.runEvidence;
				void (async () => { try { for await (const chunk of event.execution.read()) { if (evidence) { evidence.output = (evidence.output + chunk).slice(-12000); } } } finally { this.scheduleReview(); } })().catch(() => {});
			})
		);
		this.pi.start(); this.refresh();
		if (!context.globalState.get('welcomed')) {
			void context.globalState.update('welcomed', true); this.open();
		}
		if (context.globalState.get('pendingLab')) {
			void context.globalState.update('pendingLab', false);
			void this.openLab().catch(error => this.report(error));
		}
	}

	private get config(): vscode.WorkspaceConfiguration { return vscode.workspace.getConfiguration('margin'); }
	private get live(): boolean { return this.config.get('live', true); }
	private open(): void { void vscode.commands.executeCommand('margin.tutor.focus'); }
	private stop(): void { clearTimeout(this.timer); if (this.controller) { this.lastAutoKey = ''; this.controller.abort(); } this.controller = undefined; this.busy = ''; this.liveStatus = ''; }
	private liveContext(): LiveContext {
		const doc = this.editor?.document;
		const step = this.lesson?.steps[this.lesson.index];
		return { live: this.live, focused: vscode.window.state.focused, connected: this.pi.subscription, goal: this.goal, busy: !!this.busy,
			uri: doc && !doc.isClosed ? doc.uri.toString() : '', version: doc?.version || 0, code: doc?.getText() || '',
			diagnostics: JSON.stringify(doc ? vscode.languages.getDiagnostics(doc.uri).map(d => [d.range.start.line, d.message]) : []),
			lesson: this.lesson && step ? { uri: this.lesson.uri, code: this.lesson.code, index: this.lesson.index, target: step.target, check: step.check } : undefined,
			run: this.runEvidence };
	}
	private scheduleReview(): void {
		clearTimeout(this.timer);
		if (this.disposed || Date.now() < this.quietUntil) { return; }
		const context = this.liveContext();
		const action = liveAction(context);
		if (!action || liveKey(context) === this.lastAutoKey) { return; }
		this.liveStatus = vscode.l10n.t('I’ll take a look when you pause'); this.refresh();
		this.timer = setTimeout(() => {
			const current = this.liveContext(); const next = liveAction(current);
			if (!next || this.disposed || Date.now() < this.quietUntil || liveKey(current) === this.lastAutoKey) { return; }
			this.lastAutoKey = liveKey(current);
			void (next === 'check' ? this.checkStep(true) : this.requestGuidance('review', true));
		}, liveDelay(this.config.get('pauseSeconds', 4), this.lastReview, Date.now()));
	}

	async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
		this.view = view;
		const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
		view.webview.options = { enableScripts: true, localResourceRoots: [media] };
		const nonce = randomBytes(24).toString('base64');
		const template = await readFile(join(media.fsPath, 'tutor.html'), 'utf8');
		view.webview.html = template.replaceAll('{{cspSource}}', view.webview.cspSource).replaceAll('{{nonce}}', nonce)
			.replaceAll('{{style}}', view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'tutor.css')).toString())
			.replaceAll('{{script}}', view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'tutor.js')).toString());
		this.disposables.push(view.webview.onDidReceiveMessage((message: ViewMessage) => { void this.receive(message).catch(error => this.report(error)); }));
		this.refresh();
	}

	private async receive(message: ViewMessage): Promise<void> {
		if (!message || typeof message.command !== 'string') { return; }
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
			case 'end': this.stop(); this.lesson = undefined; this.notice = ''; workbench('margin.internal.clear'); this.refresh(); break;
			case 'live': await this.toggleLive(); break;
			case 'run': await this.run(); break;
			case 'tour': await this.tour(); break;
			case 'lab': await this.openLab(); break;
			case 'settings': this.showSettings = !this.showSettings; this.refresh(); break;
			case 'saveSettings': {
				if (this.pi.models.some(item => item.id === message.model)) { await this.config.update('model', message.model, vscode.ConfigurationTarget.Global); }
				if (['low', 'medium', 'high', 'xhigh'].includes(message.effort || '')) { await this.config.update('thinkingEffort', message.effort, vscode.ConfigurationTarget.Global); }
				this.showSettings = false; this.refresh(); break;
			}
			case 'login': this.pi.login(); break;
			case 'authResponse': this.pi.submitLogin(value); break;
			case 'cancelLogin': this.pi.cancelLogin(); break;
			case 'reconnect': this.stop(); this.pi.reconnect(); break;
			case 'speak': this.speak(); break;
			case 'clearChat': this.history = []; this.refresh(); break;
			case 'openFolder': await vscode.commands.executeCommand('workbench.action.files.openFolder'); break;
		}
	}

	private saveSession(): void { void this.context.workspaceState.update('session', { history: this.history.slice(-40), references: this.references, lesson: this.lesson }); }
	private refresh(): void {
		if (this.disposed) { return; }
		clearTimeout(this.saveTimer); this.saveTimer = setTimeout(() => this.saveSession(), 800);
		this.status.text = this.busy ? '$(loading~spin) Tutor' : this.live ? '$(lightbulb) Tutor' : '$(debug-pause) Tutor';
		this.status.tooltip = this.busy || (this.live ? vscode.l10n.t('Margin Tutor · Watching while you learn') : vscode.l10n.t('Margin Tutor · Live feedback paused'));
		const state: PillState = this.busy ? 'thinking' : !this.pi.ready ? 'idle' : !this.pi.subscription ? 'offline' : !this.live ? 'paused' : this.goal ? 'watching' : 'idle';
		if (state !== this.lastPill) { this.lastPill = state; workbench('margin.internal.status', { state }); }
		const doc = this.editor?.document;
		void this.view?.webview.postMessage({ type: 'state', goal: this.goal, live: this.live, busy: this.busy, error: this.error, notice: this.notice,
			reduceMotion: vscode.workspace.getConfiguration('workbench').get('reduceMotion') === 'on',
			file: doc ? basename(doc.fileName) : '', language: doc?.languageId || '', diagnostics: doc ? vscode.languages.getDiagnostics(doc.uri).length : 0,
			liveStatus: this.liveStatus || (this.live ? (this.goal ? vscode.l10n.t('Watching your code · hints appear beside the line') : vscode.l10n.t('Tell me what you want to build to start live help')) : vscode.l10n.t('Live help paused')),
			lesson: this.lesson, observation: this.observation, history: this.history, references: this.references.map(item => item.name),
			settings: this.showSettings, connection: { ready: this.pi.ready, subscription: this.pi.subscription, message: this.pi.message, models: this.pi.models, loggingIn: this.pi.loggingIn, prompt: this.pi.loginPrompt },
			model: this.config.get('model'), effort: this.config.get('thinkingEffort'), running: !!this.task
		});
	}

	private async setGoal(value?: string): Promise<void> {
		const next = value ?? await vscode.window.showInputBox({ title: vscode.l10n.t('What are you learning?'), prompt: vscode.l10n.t('Describe the assignment or the result you want to build.'), value: this.goal, ignoreFocusOut: true });
		if (next === undefined) { return; }
		this.stop(); this.goal = next.trim().slice(0, 20000); this.lesson = undefined; this.observation = undefined; this.notice = ''; this.error = '';
		this.lastAutoKey = ''; this.quietUntil = 0;
		await this.context.workspaceState.update('goal', this.goal); workbench('margin.internal.clear'); this.open(); this.refresh(); this.scheduleReview();
	}
	private async toggleLive(): Promise<void> { await this.config.update('live', !this.live, vscode.ConfigurationTarget.Global); this.refresh(); }

	/** The Clicky-style way in: say what you want to do; the answer arrives beside the line, step by step. */
	private async ask(value?: string): Promise<void> {
		const typed = value ?? await vscode.window.showInputBox({
			title: vscode.l10n.t('Ask Margin'),
			placeHolder: vscode.l10n.t('What do you want to do? e.g. add “nice” to the end of the input'),
			prompt: vscode.l10n.t('Margin points at the line and shows you what to write, one step at a time.'),
			ignoreFocusOut: true
		});
		const question = typed?.trim().slice(0, 2000);
		if (!question) { return; }
		if (!this.goal) { this.goal = question; await this.context.workspaceState.update('goal', this.goal); this.quietUntil = 0; }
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

	private snapshot(): { editor: vscode.TextEditor; code: string; version: number; uri: string; context: object } {
		const editor = this.editor;
		if (!editor || editor.document.isClosed) { throw new Error(vscode.l10n.t('Open a source file so the tutor can see your code.')); }
		const doc = editor.document;
		const code = doc.getText();
		if (code.length > 90000) { throw new Error(vscode.l10n.t('This file is large. Open a smaller source file for a focused lesson.')); }
		return { editor, code, version: doc.version, uri: doc.uri.toString(), context: {
			assignment: this.goal, filename: basename(doc.fileName), language: doc.languageId, code,
			documentVersion: doc.version, selection: doc.getText(editor.selection), references: this.references,
			diagnostics: vscode.languages.getDiagnostics(doc.uri).slice(0, 30).map(item => ({ line: item.range.start.line + 1, endLine: item.range.end.line + 1, message: item.message, severity: item.severity, source: item.source })),
			history: this.history.slice(-8), run: this.runEvidence?.uri === doc.uri.toString() ? this.runEvidence : undefined,
			model: this.config.get('model'), effort: this.config.get('thinkingEffort')
		} };
	}
	private isCurrent(snapshot: { uri: string; version: number }, controller: AbortController): boolean {
		return !controller.signal.aborted && this.controller === controller && this.editor?.document.uri.toString() === snapshot.uri && this.editor.document.version === snapshot.version;
	}
	private report(error: unknown): void {
		if (error instanceof Error && error.message === 'cancelled') { return; }
		this.error = error instanceof Error ? (error.message === 'fetch failed' ? vscode.l10n.t('Could not reach Codex. Check your connection, then reconnect Pi in Tutor Settings.') : error.message) : String(error);
		this.refresh(); workbench('margin.internal.settle', {});
	}

	private async requestGuidance(kind: 'review' | 'guide', automatic = false, question = ''): Promise<void> {
		this.stop(); this.error = ''; this.notice = '';
		if (!automatic) { workbench('margin.internal.clear'); }
		const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot();
			this.busy = kind === 'guide' ? vscode.l10n.t('Working out the steps…') : vscode.l10n.t('Looking at your code…'); this.lastReview = Date.now(); this.refresh();
			const text = await this.pi.prompt({ ...snapshot.context, kind, format: 'guidance', automatic, question }, controller.signal);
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

	private async showStep(reveal = true): Promise<void> {
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		if (!step) { return; }
		if (this.lesson?.stale) { this.notice = vscode.l10n.t('Your code changed. Check your change to update this step.'); this.refresh(); return; }
		if (step.target === 'code') {
			const doc = this.editor?.document;
			if (!doc || (this.lesson && this.lesson.uri !== doc.uri.toString())) { this.notice = vscode.l10n.t('Return to the file for this lesson.'); this.refresh(); return; }
			const anchored = anchorStep(step, doc.getText());
			if (!anchored) { this.notice = vscode.l10n.t('That line moved. Check your change to refresh the guidance.'); this.refresh(); return; }
			step.line = anchored.line; step.endLine = anchored.endLine;
			await vscode.commands.executeCommand('margin.internal.annotate', { ...anchored, uri: doc.uri.toString(), version: doc.version, mode: this.lesson ? 'guide' : 'watch', reveal, compact: !reveal, stepIndex: this.lesson?.index, stepCount: this.lesson?.steps.length });
		} else if (reveal) {
			const lesson = this.lesson;
			const index = lesson?.index;
			const result = await vscode.commands.executeCommand<string>('margin.internal.pointAt', { ...step, stepIndex: this.lesson?.index || 0, stepCount: this.lesson?.steps.length || 1 });
			if (result === 'clicked' && lesson && lesson === this.lesson && index === lesson.index) { await this.advance(vscode.l10n.t('You clicked the highlighted control.')); }
			else if (result === 'unavailable') { this.notice = vscode.l10n.t('That control is currently hidden. Open it through the View menu, then try Show me again.'); this.refresh(); }
		} else {
			// Automatic flow: keep the learner in the editor. The card morphs to describe the control step;
			// a finished run completes a terminal step, and Show me still spotlights the actual control.
			const doc = this.editor?.document;
			if (!doc || !this.editor) { return; }
			const previous = this.lesson && this.lesson.index > 0 ? this.lesson.steps[this.lesson.index - 1] : undefined;
			const anchored = previous?.target === 'code' ? anchorStep(previous, doc.getText()) : undefined;
			const line = anchored?.line || Math.max(1, this.editor.selection.active.line + 1);
			const mentionsRun = /⌘\s*R|command-?r|cmd-?r/i.test(step.action);
			const action = (step.target === 'terminal' || step.target === 'debug') && !mentionsRun ? vscode.l10n.t('{0} Press ⌘R to run this file.', step.action) : step.action;
			await vscode.commands.executeCommand('margin.internal.annotate', { uri: doc.uri.toString(), version: doc.version, line, endLine: line, title: step.title, explanation: step.explanation, action, code: '', quote: '', mode: this.lesson ? 'guide' : 'watch', reveal: false, compact: true, stepIndex: this.lesson?.index, stepCount: this.lesson?.steps.length });
		}
	}

	private async checkStep(automatic = false, afterRun = false): Promise<void> {
		const lesson = this.lesson;
		if (!lesson) { await this.requestGuidance('review', automatic); return; }
		const step = lesson.steps[lesson.index];
		if (step.target !== 'code' && !afterRun) { await this.showStep(); return; }
		this.stop(); this.error = ''; const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot();
			if (snapshot.uri !== lesson.uri) { throw new Error(vscode.l10n.t('Open the lesson’s source file before checking your change.')); }
			if (step.check === 'run' && (!this.runEvidence?.finishedAt || this.runEvidence.uri !== snapshot.uri || this.runEvidence.documentVersion !== snapshot.version)) { throw new Error(vscode.l10n.t('Run this version of the file first, then check the result.')); }
			this.busy = vscode.l10n.t('Checking your change…'); this.lastReview = Date.now(); this.refresh();
			const text = await this.pi.prompt({ ...snapshot.context, kind: 'check', format: 'guidance', previousStep: step, previousCode: lesson.code, automatic }, controller.signal);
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
			if (doc) { this.lesson.code = doc.getText(); this.lesson.version = doc.version; }
			this.refresh();
			// After an automatic check the card morphs in place; after a click or skip the next control is spotlighted at once.
			await this.showStep(!automatic);
		}
		this.refresh();
	}
	private async skipStep(): Promise<void> {
		if (!this.lesson) { return; }
		this.stop(); this.error = '';
		await this.advance(vscode.l10n.t('Skipped that step.'), false);
	}
	private async moreHint(): Promise<void> {
		if (this.lesson?.stale) { await this.checkStep(true); return; }
		this.stop();
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		if (!step) { await this.requestGuidance('review', true); return; }
		if (step.hint) { step.action = step.hint; step.hint = ''; await this.showStep(false); this.refresh(); return; }
		this.stop(); this.error = ''; const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot(); this.busy = vscode.l10n.t('Finding a more specific hint…'); this.refresh();
			const text = await this.pi.prompt({ ...snapshot.context, kind: 'hint', format: 'guidance', previousStep: step }, controller.signal);
			if (!this.isCurrent(snapshot, controller)) { return; }
			const revised = parseGuidance(text).steps.map(item => anchorStep(item, snapshot.code)).find(item => !!item);
			if (revised) { if (this.lesson) { this.lesson.steps[this.lesson.index] = revised; } else { this.observation = revised; } await this.showStep(false); }
		} catch (error) { if (!controller.signal.aborted) { this.report(error); } }
		finally { if (this.controller === controller) { this.busy = ''; this.controller = undefined; this.refresh(); } }
	}

	/**
	 * Suggestions while typing, the way a guide standing beside you says "now write this".
	 * The current step's code appears as ghost text on its line instantly; otherwise a fast
	 * Codex model proposes the next few characters toward the goal. Tab accepts; typing ignores.
	 */
	private async inlineSuggestions(document: vscode.TextDocument, position: vscode.Position, context: vscode.InlineCompletionContext, token: vscode.CancellationToken): Promise<vscode.InlineCompletionItem[] | undefined> {
		if (!this.config.get('inlineSuggestions', true) || !this.live || document.uri.toString() !== this.editor?.document.uri.toString()) { return; }
		const lineText = document.lineAt(position.line).text;
		const typedBefore = lineText.slice(0, position.character);
		const item = (text: string) => [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		if (step?.target === 'code' && step.code) {
			// A cleared line loses its quote; the step's last known line still says where the answer goes.
			const anchored = anchorStep(step, document.getText());
			const anchorLine = (anchored?.line || step.line) - 1;
			const anchorText = anchorLine >= 0 && anchorLine < document.lineCount ? document.lineAt(anchorLine).text : '';
			const rest = anchorLine >= 0 ? stepCompletion(step.code, anchorLine, position.line, lineText, position.character, anchorText) : undefined;
			this.log.info(`suggest: step line ${anchorLine + 1}, cursor ${position.line + 1}:${position.character}, ghost ${JSON.stringify(rest ?? null)}`);
			if (rest) { return item(rest); }
		}
		if (!this.pi.subscription || !this.goal.trim() || lineText.slice(position.character).trim() || document.getText().length > 90000) { return; }
		const key = `${document.uri.toString()}:${document.version}:${position.line}:${position.character}`;
		if (this.suggestCache?.key === key) { return this.suggestCache.text ? item(this.suggestCache.text) : undefined; }
		const pause = context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic ? 450 : 0;
		const wait = Math.max(pause, 1200 - (Date.now() - this.lastSuggestAt));
		if (wait > 0) { await new Promise(resolve => setTimeout(resolve, wait)); }
		if (token.isCancellationRequested) { return; }
		this.lastSuggestAt = Date.now();
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 12000);
		const cancel = token.onCancellationRequested(() => controller.abort());
		try {
			const from = new vscode.Position(Math.max(0, position.line - 80), 0);
			const to = document.lineAt(Math.min(document.lineCount - 1, position.line + 30)).range.end;
			const text = await this.pi.prompt({
				kind: 'complete', format: 'complete', assignment: this.goal, language: document.languageId, filename: basename(document.fileName),
				before: document.getText(new vscode.Range(from, position)), after: document.getText(new vscode.Range(position, to)),
				step: step ? { title: step.title, action: step.action, code: step.code } : undefined,
				model: this.config.get('suggestModel', 'gpt-5.6-sol'), effort: 'low'
			}, controller.signal);
			const cleaned = cleanCompletion(text, typedBefore);
			this.suggestCache = { key, text: cleaned };
			this.log.info(`suggest: model ${JSON.stringify(cleaned)} for ${JSON.stringify(typedBefore.slice(-40))}`);
			return cleaned ? item(cleaned) : undefined;
		} catch (error) { if (!controller.signal.aborted) { this.log.warn('suggest: ' + (error instanceof Error ? error.message : String(error))); } return; }
		finally { clearTimeout(timer); cancel.dispose(); }
	}

	private async chat(question: string): Promise<void> {
		this.open(); this.stop(); this.error = ''; const controller = new AbortController(); this.controller = controller;
		try {
			const snapshot = this.snapshot();
			this.history.push({ role: 'user', text: question });
			const reply: ChatMessage = { role: 'assistant', text: '' }; this.history.push(reply);
			this.history = this.history.slice(-40); this.busy = vscode.l10n.t('Tutor is thinking…'); this.refresh();
			const response = await this.pi.prompt({ ...snapshot.context, kind: 'chat', question }, controller.signal, delta => {
				if (this.isCurrent(snapshot, controller)) { reply.text += delta; this.refresh(); }
			});
			if (this.isCurrent(snapshot, controller)) { reply.text = response; }
		} catch (error) { if (!controller.signal.aborted) { this.report(error); } }
		finally { if (this.controller === controller) { this.busy = ''; this.controller = undefined; this.refresh(); } }
	}

	private async run(): Promise<void> {
		if (!vscode.workspace.isTrusted) { await vscode.commands.executeCommand('workbench.trust.manage'); return; }
		const editor = this.editor;
		if (!editor) { return; }
		if (this.task) { this.task.terminate(); return; }
		if (!await editor.document.save()) { return; }
		const doc = editor.document;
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
		if (!command) { await vscode.commands.executeCommand('workbench.action.tasks.runTask'); return; }
		await mkdir(this.context.globalStorageUri.fsPath, { recursive: true });
		const task = new vscode.Task({ type: 'margin', file: doc.uri.toString() }, vscode.TaskScope.Workspace, vscode.l10n.t('Run {0}', basename(doc.fileName)), 'Margin', new vscode.ShellExecution(command, { cwd: dirname(doc.uri.fsPath) }));
		task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, focus: true, clear: true, showReuseMessage: false };
		this.runEvidence = { uri: doc.uri.toString(), documentVersion: doc.version, output: '' };
		this.runCommand = command;
		this.task = await vscode.tasks.executeTask(task); this.refresh();
	}

	private speak(text?: string): void {
		this.voice?.kill();
		const step = this.lesson?.steps[this.lesson.index] || this.observation;
		const narration = text || (step ? `${step.title}. ${step.explanation} ${step.action}` : this.history.filter(item => item.role === 'assistant').at(-1)?.text);
		if (!narration) { return; }
		const child = spawn(join(this.resources, 'MarginVoice'), [], { stdio: ['pipe', 'ignore', 'ignore'] });
		this.voice = child;
		child.on('error', () => this.report(new Error(vscode.l10n.t('Voice narration could not start.'))));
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
		this.open(); this.stop(); this.error = ''; this.notice = '';
		const make = (target: GuideStep['target'], title: string, explanation: string, action: string): GuideStep => ({ target, title, explanation, action, code: '', line: 0, endLine: 0, quote: '', check: 'click' });
		this.lesson = { title: vscode.l10n.t('Find your way around'), index: 0, uri: this.editor?.document.uri.toString() || '', version: 0, code: '', stale: false, steps: [
			make('explorer', vscode.l10n.t('Your project files'), vscode.l10n.t('Explorer shows the files and folders in your project. Open a file here to work on it.'), vscode.l10n.t('Click Explorer in the activity bar.')),
			make('problems', vscode.l10n.t('Understand an error'), vscode.l10n.t('Problems collects diagnostics from language extensions. Clicking an error takes you to its source line.'), vscode.l10n.t('Click the Problems tab.')),
			make('terminal', vscode.l10n.t('Run and inspect'), vscode.l10n.t('The integrated terminal runs your program and accepts input. Margin can help you interpret a run when you ask.'), vscode.l10n.t('Click the Terminal tab.')),
			make('extensions', vscode.l10n.t('Make it your workspace'), vscode.l10n.t('Install language tools, themes, and debuggers from Open VSX, or use Install from VSIX. This is the real Code-OSS extension system.'), vscode.l10n.t('Click Extensions in the activity bar.'))
		] };
		this.refresh(); await this.showStep();
	}
	dispose(): void { this.disposed = true; clearTimeout(this.saveTimer); this.saveSession(); this.stop(); this.voice?.kill(); for (const disposable of this.disposables) { disposable.dispose(); } }
}

export function activate(context: vscode.ExtensionContext): void { context.subscriptions.push(new Tutor(context)); }
