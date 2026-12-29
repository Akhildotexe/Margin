/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getActiveWindow } from '../../../../base/browser/dom.js';
import { timeout } from '../../../../base/common/async.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { Range } from '../../../../editor/common/core/range.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { KeyCode } from '../../../../base/common/keyCodes.js';
import { localize, localize2 } from '../../../../nls.js';
import { MenuId, MenuRegistry } from '../../../../platform/actions/common/actions.js';
import { IContextKeyService, RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { KeybindingsRegistry, KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { IClipboardService } from '../../../../platform/clipboard/common/clipboardService.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { IStorageService, StorageScope, StorageTarget } from '../../../../platform/storage/common/storage.js';
import { IMarkerService } from '../../../../platform/markers/common/markers.js';
import { IWorkspaceTrustManagementService } from '../../../../platform/workspace/common/workspaceTrust.js';
import { IWorkspaceContextService, WorkbenchState } from '../../../../platform/workspace/common/workspace.js';
import { ILanguageService } from '../../../../editor/common/languages/language.js';
import { IPaneCompositePartService } from '../../../services/panecomposite/browser/panecomposite.js';
import { ISCMService } from '../../scm/common/scm.js';
import { MarginSignIn } from './marginSignIn.js';
import { MarginInbox, RunStatus } from './marginInbox.js';
import { AgentStatus, MarginAgents } from './marginAgents.js';
import { MarginBar } from './marginBar.js';
import { MarginGlance } from './marginGlance.js';
import { MarginVitalsReading } from './marginVitals.js';
import { IWorkbenchEnvironmentService } from '../../../services/environment/common/environmentService.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IEditorGroupsService } from '../../../services/editor/common/editorGroupsService.js';
import { MarginEditorLayout } from './marginEditorLayout.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { isVisibleControl, MarginControlGuide } from './marginControlGuide.js';
import { findOnboardingTarget, ONBOARDING_TARGET_ATTR } from '../../onboarding/browser/spotlight/onboardingTarget.js';
import { MarginGuidance, MarginHint } from './marginHint.js';
import { MarginTyping } from './marginNote.js';
import { MarginPill, MarginStatus, marginStates } from './marginPill.js';
import { Point } from './marginPlacement.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { Extensions as ConfigurationExtensions, IConfigurationRegistry } from '../../../../platform/configuration/common/configurationRegistry.js';
import { Registry } from '../../../../platform/registry/common/platform.js';
import { IInstantiationService } from '../../../../platform/instantiation/common/instantiation.js';
import { MarginMcp } from './marginMcp.js';
import { MarginSettings } from './marginSettings.js';
import { MarginSpotlight } from './marginSpotlight.js';
import { MarginStart } from './marginStart.js';
import { MarginConnection, MarginWelcome } from './marginWelcome.js';
import './margin.css';
import './marginShell.css';
import './marginEditorScroll.css';

const metersKey = 'workbench.margin.showActivityMeters';
Registry.as<IConfigurationRegistry>(ConfigurationExtensions.Configuration).registerConfiguration({
	id: 'workbench',
	properties: {
		[metersKey]: {
			type: 'boolean', default: true,
			description: localize('margin.meters', "Show CPU, memory and GPU meters in Margin's toolbar when space allows.")
		}
	}
});

interface MarginTarget {
	action?: string;
	stepIndex?: number;
	stepCount?: number;
	target: string;
	label?: string;
	title?: string;
	explanation?: string;
}

const MarginHintFocused = new RawContextKey<boolean>('marginHintFocused', false, localize('margin.hintFocused', "Whether keyboard focus is inside the Margin companion card"));

/** Controls that own a stable onboarding marker. */
const targets: Record<string, string> = {
	explorer: 'workbench.view.explorer', search: 'workbench.view.search',
	sourceControl: 'workbench.view.scm', debug: 'workbench.view.debug',
	extensions: 'workbench.view.extensions', terminal: 'terminal',
	problems: 'workbench.panel.markers', output: 'workbench.panel.output', debugConsole: 'workbench.panel.repl',
	tutor: 'workbench.view.extension.margin-coach'
};
const panelTargets = new Set(['terminal', 'problems', 'output', 'debugConsole']);
/** Well-known controls resolved from the live workbench DOM, first visible match wins. */
const selectors: Record<string, string[]> = {
	commandCenter: ['.margin-bar-search', '.command-center .command-center-quick-pick', '.command-center-center', '.command-center'],
	quickInput: ['.quick-input-widget .quick-input-box input', '.quick-input-widget'],
	manage: ['.margin-bar-settings', '.part.activitybar .action-item[aria-label^="Manage"]', '.action-item[aria-label^="Manage"]'],
	accounts: ['.margin-bar-agents', '.part.activitybar .action-item[aria-label^="Accounts"]', '.action-item[aria-label^="Accounts"]'],
	settingsSearch: ['.margin-settings-search input', '.settings-editor .suggest-input-container', '.settings-editor .settings-header-widget'],
	editorTabs: ['.editor-group-container.active .tabs-container', '.tabs-container'],
	statusBar: ['.margin-glance', '.part.statusbar'],
};
const below = new Set(['commandCenter', 'quickInput', 'editorTabs']);

/** Adds contextual teaching to the real workbench while keeping editor ownership intact. */
const welcomeDoneKey = 'margin.welcome.done';
const profileNameKey = 'margin.profile.name';

class MarginWorkbenchContribution extends Disposable {
	private readonly glance: MarginGlance;
	static readonly ID = 'workbench.contrib.margin';
	private readonly annotation = this._register(new MutableDisposable<DisposableStore>());
	private readonly spotlight = this._register(new MutableDisposable<DisposableStore>());
	private readonly pillStore = this._register(new MutableDisposable<DisposableStore>());
	private hint?: MarginHint;
	private hintUri = '';
	private setRange?: (range: Range, explanation: string) => void;
	private pill?: MarginPill;
	private lastControl?: { at: Point; index: number; time: number };
	private status: MarginStatus = { state: 'idle' };
	private readonly hintFocused: ReturnType<typeof MarginHintFocused.bindTo>;

	private readonly welcome = this._register(new MutableDisposable<MarginWelcome>());
	private connection: MarginConnection = {};

	constructor(
		@IEditorService private readonly editorService: IEditorService,
		@IEditorGroupsService groups: IEditorGroupsService,
		@ICommandService private readonly commandService: ICommandService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IHoverService private readonly hoverService: IHoverService,
		@IAccessibilityService private readonly accessibilityService: IAccessibilityService,
		@IClipboardService private readonly clipboardService: IClipboardService,
		@IContextKeyService contextKeyService: IContextKeyService,
		@IStorageService private readonly storageService: IStorageService,
		@IQuickInputService quickInputService: IQuickInputService,
		@IWorkbenchEnvironmentService environmentService: IWorkbenchEnvironmentService,
		@IPaneCompositePartService paneCompositeService: IPaneCompositePartService,
		@ISCMService scmService: ISCMService,
		@IWorkspaceContextService workspaceService: IWorkspaceContextService,
		@IMarkerService markerService: IMarkerService,
		@ILanguageService languageService: ILanguageService,
		@IConfigurationService configuration: IConfigurationService,
		@IWorkspaceTrustManagementService trust: IWorkspaceTrustManagementService,
		@IInstantiationService factory: IInstantiationService,
	) {
		super();
		const inbox = this._register(new MarginInbox(layoutService.mainContainer, commandService, markerService));
		const signIn = this._register(new MutableDisposable<MarginSignIn>());
		const agents = this._register(new MarginAgents(layoutService.mainContainer, commandService, storageService));
		const bar = this._register(new MarginBar(layoutService, paneCompositeService, commandService, scmService, workspaceService, hoverService, inbox.root, agents.root, storageService));
		this._register(CommandsRegistry.registerCommand('margin.editLayout', () => bar.editLayout()));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.editLayout', title: localize2('margin.layout', "Margin: Edit Layout") } }));
		const syncMeters = () => { bar.vitals.setVisible(configuration.getValue<boolean>(metersKey)); };
		syncMeters();
		this._register(configuration.onDidChangeConfiguration(e => { if (e.affectsConfiguration(metersKey)) { syncMeters(); } }));
		const settings = this._register(new MutableDisposable<MarginSettings>());
		const servers = this._register(new MutableDisposable<MarginMcp>());
		this._register(CommandsRegistry.registerCommand('margin.openMcp', () => {
			if (!servers.value) {
				settings.clear();
				servers.value = factory.createInstance(MarginMcp, () => servers.clear());
			}
		}));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.openMcp', title: localize2('margin.mcp', "Margin: MCP Marketplace and Project Servers") } }));
		this._register(CommandsRegistry.registerCommand('margin.openPreferences', () => {
			if (!settings.value) {
				settings.value = new MarginSettings(layoutService.mainContainer, configuration, commandService, workspaceService, trust, () => settings.clear());
			}
		}));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.openPreferences', title: localize2('margin.preferences', "Margin: Open Settings") } }));
		this._register(CommandsRegistry.registerCommand('margin.internal.vitals', (_accessor, reading: MarginVitalsReading) => bar.vitals.set(reading)));
		this._register(CommandsRegistry.registerCommand('margin.internal.getVitals', () => bar.vitals.latest));
		this._register(CommandsRegistry.registerCommand('margin.internal.runStatus', (_accessor, status: RunStatus) => inbox.runStatus(status)));
		this._register(CommandsRegistry.registerCommand('margin.agents', () => { settings.clear(); agents.toggle(); }));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.agents', title: localize2('margin.agents', "Margin: Usage") } }));
		const updateAgents = (state: AgentStatus) => {
			if (!state?.chatgpt?.connection) { return; }
			agents.update(state);

		};
		let agentEvents = false;
		this._register(CommandsRegistry.registerCommand('margin.internal.agents', (_accessor, state: AgentStatus) => {
			agentEvents = true; updateAgents(state);
		}));
		void commandService.executeCommand<AgentStatus>('margin.agentStatus').then(value => {
			if (!agentEvents && value) { updateAgents(value); }
		}, () => { /* The tutor can reconnect after startup. */ });
		this._register(CommandsRegistry.registerCommand('margin.notifications', () => inbox.toggle()));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.notifications', title: localize2('margin.inbox', "Margin: Notifications") } }));
		this.glance = this._register(new MarginGlance(layoutService, groups.mainPart, editorService, markerService, languageService, commandService, hoverService));
		this._register(new MarginEditorLayout(layoutService));
		this._register(new MarginSpotlight(quickInputService, commandService, layoutService));
		const start = this._register(new MutableDisposable<MarginStart>());
		const newProject = () => {
			if (start.value) { return; }
			start.value = new MarginStart(layoutService.mainContainer, commandService, storageService, () => start.clear());
			start.value.setConnection(this.connection);
		};
		this._register(CommandsRegistry.registerCommand('margin.newProject', newProject));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.newProject', title: localize2('margin.start', "Margin: New Project") } }));
		this._register(MenuRegistry.appendMenuItem(MenuId.MenubarFileMenu, { group: '1_new', order: 0, command: { id: 'margin.newProject', title: localize('margin.start.menu', "New Project…") } }));
		this._register(editorService.onDidActiveEditorChange(() => { if (editorService.activeEditor) { start.clear(); } }));
		const onConnection = (connection: MarginConnection) => {
			this.connection = connection && typeof connection === 'object' ? connection : {};
			inbox.connection(this.connection.tutorLabel ? { subscription: true } : this.connection);
			inbox.tutorIssue(this.connection.tutorIssue, this.connection.tutorLabel);
			start.value?.setConnection(this.connection);
			this.welcome.value?.setConnection(this.connection);
			signIn.value?.setConnection(this.connection);
		};
		this._register(CommandsRegistry.registerCommand('margin.internal.connection', (_accessor, connection: MarginConnection) => onConnection(connection)));
		const refreshConnection = () => {
			const before = this.connection;
			void commandService.executeCommand<MarginConnection>('margin.connectionStatus').then(value => {
				if (value && this.connection === before) { onConnection(value); }
			}, () => { if (this.connection === before) { signIn.value?.setConnection({ issue: 'unavailable' }); } });
		};
		// A fast extension host can finish its first status check before this listener is registered.
		refreshConnection();
		this._register(CommandsRegistry.registerCommand('margin.connect', () => {
			if (!signIn.value) {
				signIn.value = new MarginSignIn(layoutService.mainContainer, commandService, () => signIn.clear());
				signIn.value.setConnection(this.connection);
				refreshConnection();
			}
		}));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.connect', title: localize2('margin.connect', "Margin: Connect ChatGPT") } }));
		this._register(CommandsRegistry.registerCommand('margin.welcome', () => this.showWelcome()));
		this._register(MenuRegistry.appendMenuItem(MenuId.CommandPalette, { command: { id: 'margin.welcome', title: localize2('margin.welcome.command', "Margin: Show Welcome") } }));
		if (!environmentService.skipWelcome && workspaceService.getWorkbenchState() === WorkbenchState.EMPTY && !editorService.activeEditor) { newProject(); }
		this.hintFocused = MarginHintFocused.bindTo(contextKeyService);
		// Escape must reach the card even when the workbench dispatcher would otherwise claim it.
		this._register(KeybindingsRegistry.registerCommandAndKeybindingRule({
			id: 'margin.hint.fold', weight: KeybindingWeight.WorkbenchContrib + 100, when: MarginHintFocused, primary: KeyCode.Escape,
			handler: () => this.hint?.foldAndReturn()
		}));
		this._register(CommandsRegistry.registerCommand('margin.internal.annotate', (_accessor, guide: MarginGuidance) => this.annotate(guide)));
		this._register(CommandsRegistry.registerCommand('margin.internal.flushSession', () => this.storageService.flush()));
		this._register(CommandsRegistry.registerCommand('margin.internal.clear', () => { this.pill?.setTyping(undefined); this.annotation.clear(); this.spotlight.clear(); }));
		this._register(CommandsRegistry.registerCommand('margin.internal.typing', (_accessor, feedback: MarginTyping) => this.setTyping(feedback)));
		this._register(CommandsRegistry.registerCommand('margin.internal.settle', (_accessor, args?: { dismiss?: boolean }) => this.settle(args)));
		this._register(CommandsRegistry.registerCommand('margin.internal.status', (_accessor, status: MarginStatus) => this.setStatus(status)));
		this._register(CommandsRegistry.registerCommand('margin.internal.pointAt', (_accessor, target: MarginTarget) => this.pointAt(target)));
		this._register(this.editorService.onDidActiveEditorChange(() => { this.pill?.setTyping(undefined); this.annotation.clear(); this.spotlight.clear(); this.attachPill(); this.easeEditorIn(); }));
		this.attachPill();
	}

	/** Rejects stale context; the floating card never reflows or edits source. */
	private annotate(guide: MarginGuidance): boolean {
		const editor = getCodeEditor(this.editorService.activeTextEditorControl);
		const model = editor?.getModel();
		if (!editor || !model || !guide || model.uri.toString() !== guide.uri || model.getVersionId() !== guide.version
			|| !Number.isInteger(guide.line) || guide.line < 1 || guide.line > model.getLineCount()
			|| typeof guide.title !== 'string' || typeof guide.explanation !== 'string' || typeof guide.action !== 'string') {
			return false;
		}
		const end = Math.max(guide.line, Math.min(Number.isInteger(guide.endLine) ? guide.endLine : guide.line, model.getLineCount()));
		const range = new Range(guide.line, 1, end, model.getLineMaxColumn(end));
		this.pill?.setTyping(undefined);
		if (this.hint && this.hint.editor === editor && this.hintUri === guide.uri) {
			// Same file, newer step: morph in place instead of blinking a fresh card.
			this.setRange?.(range, guide.explanation); this.hint.update(guide);
		} else {
			this.annotation.clear();
			const store = new DisposableStore(); this.annotation.value = store;
			const decoration = editor.createDecorationsCollection();
			const setRange = (range: Range, explanation: string) => decoration.set([{
				range, options: { description: 'margin-teaching-anchor', isWholeLine: true,
					className: 'margin-teaching-line', linesDecorationsClassName: 'margin-teaching-gutter',
					hoverMessage: { value: explanation.slice(0, 1200), isTrusted: false } }
			}]);
			this.setRange = setRange; setRange(range, guide.explanation);
			const hint = store.add(new MarginHint(editor, guide, this.commandService, this.hoverService, this.accessibilityService, this.clipboardService, () => this.annotation.clear(), focused => this.hintFocused.set(focused), this.pill?.pointerPosition));
			this.hint = hint; this.hintUri = guide.uri; this.pill?.setHidden(true);
			store.add(toDisposable(() => { decoration.clear(); this.hint = undefined; this.hintUri = ''; this.setRange = undefined; this.pill?.setHidden(false); }));
			store.add(editor.onDidChangeModel(() => this.annotation.clear()));
			// Edits keep the card: the decoration tracks the line and the tutor confirms after the pause.
			store.add(editor.onDidChangeModelContent(() => {
				const current = editor.getModel(); const tracked = decoration.getRange(0);
				if (!current || !tracked) { this.annotation.clear(); return; }
				const line = this.relocate(current, tracked, hint.quote);
				if (tracked.startLineNumber !== line || tracked.endLineNumber !== line) { setRange(new Range(line, 1, line, current.getLineMaxColumn(line)), hint.explanationText); }
				hint.setLine(line); hint.setPending(false);
			}));
		}
		if (guide.reveal) { editor.revealRangeInCenterIfOutsideViewport(range); }
		return true;
	}

	/** Prefers the line that still contains the quoted source; otherwise the tracked line. */
	private relocate(model: ITextModel, tracked: Range, quote: string): number {
		const count = model.getLineCount();
		const fallback = Math.max(1, Math.min(tracked.startLineNumber, count));
		if (!quote) { return fallback; }
		const to = Math.min(count, tracked.endLineNumber + 3);
		for (let line = fallback; line <= to; line++) { if (model.getLineContent(line).includes(quote)) { return line; } }
		for (let line = fallback - 1; line >= Math.max(1, tracked.startLineNumber - 3); line--) { if (model.getLineContent(line).includes(quote)) { return line; } }
		return fallback;
	}

	private settle(args?: { dismiss?: boolean }): void {
		if (!this.hint) { return; }
		if (args?.dismiss) { this.hint.fade(() => this.annotation.clear()); } else { this.hint.setPending(false); }
	}

	private setStatus(status: MarginStatus): void {
		if (!status || !marginStates.includes(status.state)) { return; }
		this.status = { state: status.state, checking: status.checking === true, follow: status.follow === true, quietUntil: typeof status.quietUntil === 'number' ? status.quietUntil : 0 };
		this.pill?.setStatus(this.status);
		this.hint?.setPending(status.state === 'thinking' && !!this.status.checking);
	}

	private showWelcome(): void {
		const welcome = new MarginWelcome(this.layoutService.mainContainer, this.storageService.get(profileNameKey, StorageScope.APPLICATION, ''), this.commandService, this.accessibilityService, name => {
			this.storageService.store(welcomeDoneKey, true, StorageScope.APPLICATION, StorageTarget.USER);
			this.storageService.store(profileNameKey, name, StorageScope.APPLICATION, StorageTarget.USER);
			this.welcome.clear();
		});
		welcome.setConnection(this.connection);
		this.welcome.value = welcome;
	}

	/** A file that comes forward fades in, so switching tabs feels like one surface changing and not a cut. */
	private easeEditorIn(): void {
		const container = getCodeEditor(this.editorService.activeTextEditorControl)?.getDomNode();
		if (!container || this.accessibilityService.isMotionReduced()) { return; }
		container.animate([{ opacity: .3 }, { opacity: 1 }], { duration: 190, easing: 'cubic-bezier(.22, .9, .32, 1)' });
	}

	private setTyping(feedback: MarginTyping): boolean {
		const editor = getCodeEditor(this.editorService.activeTextEditorControl);
		const model = editor?.getModel();
		if (!feedback || !editor || !model || feedback.uri !== model.uri.toString() || feedback.version !== model.getVersionId()) { return false; }
		const note = feedback.note;
		if (note && (!Number.isInteger(note.line) || note.line < 1 || note.line > model.getLineCount() ||
			!['tip', 'problem', 'cleared'].includes(note.kind) || typeof note.message !== 'string' ||
			(note.example !== undefined && typeof note.example !== 'string') || (note.source !== undefined && typeof note.source !== 'string') ||
			(note.detail !== undefined && typeof note.detail !== 'string') || (note.marks !== undefined && !Array.isArray(note.marks)))) { return false; }
		if (this.hint?.editor === editor) {
			this.hint.setTyping(feedback);
		} else if (this.pill?.editor === editor) {
			this.pill.setTyping(feedback);
		}
		return true;
	}

	private attachPill(): void {
		const editor = getCodeEditor(this.editorService.activeTextEditorControl);
		if (!editor || !editor.getModel()) { this.pillStore.clear(); return; }
		if (this.pill?.editor === editor) { return; }
		this.pillStore.clear();
		const store = new DisposableStore(); this.pillStore.value = store;
		const pill = store.add(new MarginPill(editor, this.glance.footer, this.commandService, this.hoverService, this.accessibilityService));
		this.pill = pill; pill.setStatus(this.status); pill.setHidden(!!this.hint);
		store.add(toDisposable(() => { if (this.pill === pill) { this.pill = undefined; } }));
		store.add(editor.onDidChangeModel(() => this.attachPill()));
	}

	/** Finds a real control by its visible name or tooltip, preferring exact and small matches. */
	private findElement(window: Window, request: MarginTarget): HTMLElement | undefined {
		const root = this.layoutService.getContainer(window);
		const visible = (element: Element): element is HTMLElement => isVisibleControl(element, window);
		if (Object.hasOwn(selectors, request.target)) {
			for (const selector of selectors[request.target]) {
				// eslint-disable-next-line no-restricted-syntax -- resolving well-known workbench controls for a teaching spotlight
				const match = Array.from(root.querySelectorAll(selector)).find(visible);
				if (match) { return match; }
			}
			return undefined;
		}
		const label = (request.label || '').trim().replace(/\s+/g, ' ').toLowerCase();
		if (!label) { return undefined; }
		const describe = (element: HTMLElement) => [element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('placeholder'), element.textContent]
			.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
		// eslint-disable-next-line no-restricted-syntax -- the learner asked for a control by name; only visible interactive elements are considered
		const candidates = Array.from(root.querySelectorAll('button, a, input, select, [role="button"], [role="tab"], [role="option"], [role="treeitem"], [role="menuitem"], [role="checkbox"], [aria-label], .action-label, .monaco-list-row, .setting-item-contents, .statusbar-item, .tab')).filter(visible);
		let best: { element: HTMLElement; score: number } | undefined;
		for (const element of candidates) {
			const text = describe(element);
			if (!text || text.length > 400 || !text.includes(label)) { continue; }
			const rect = element.getBoundingClientRect();
			const score = (text === label ? 0 : text.startsWith(label) ? 1 : 2) * 1_000_000 + rect.width * rect.height;
			if (!best || score < best.score) { best = { element, score }; }
		}
		return best?.element;
	}

	/** Anchors a non-modal companion to a real control, never guessed coordinates. */
	private async pointAt(request: MarginTarget): Promise<string> {
		this.spotlight.clear();
		const kind = !request || typeof request.target !== 'string' ? undefined
			: Object.hasOwn(targets, request.target) ? 'marker' : Object.hasOwn(selectors, request.target) ? 'selector' : request.target === 'ui' && request.label?.trim() ? 'label' : undefined;
		if (!kind) { return 'unavailable'; }
		const window = getActiveWindow();
		const isPanel = panelTargets.has(request.target);
		// The places of the side pane live in Margin's top bar, which is always showing.
		if (kind === 'marker' && (isPanel || request.target === 'tutor')) { this.layoutService.setPartHidden(false, isPanel ? Parts.PANEL_PART : Parts.AUXILIARYBAR_PART); }
		const store = new DisposableStore();
		this.spotlight.value = store;
		let cancelled = false;
		store.add(toDisposable(() => { cancelled = true; }));
		let cached: HTMLElement | undefined;
		const locate = () => {
			const stillMatches = cached && (kind === 'marker'
				? cached.getAttribute(ONBOARDING_TARGET_ATTR) === `margin.${targets[request.target]}`
				: kind === 'selector' ? selectors[request.target].some(selector => cached!.matches(selector))
					: [cached.getAttribute('aria-label'), cached.getAttribute('title'), cached.getAttribute('placeholder'), cached.textContent].filter(Boolean).join(' ').replace(/\s+/g, ' ').toLowerCase().includes(request.label!.trim().replace(/\s+/g, ' ').toLowerCase()));
			if (stillMatches && isVisibleControl(cached, window)) { return cached; }
			const candidate = kind === 'marker' ? findOnboardingTarget(window, `margin.${targets[request.target]}`) : this.findElement(window, request);
			cached = isVisibleControl(candidate, window) ? candidate : undefined;
			return cached;
		};
		let target = locate();
		// Controls opened by the previous step (Settings, the palette) take a moment to appear.
		for (let i = 0; !target && !cancelled && i < 100; i++) {
			await timeout(250);
			if (cancelled) { return 'cancelled'; }
			target = locate();
		}
		if (cancelled) { return 'cancelled'; }
		if (!target) { store.dispose(); return 'unavailable'; }
		this.annotation.clear();
		this.pill?.setHidden(true);
		store.add(toDisposable(() => this.pill?.setHidden(!!this.hint)));
		return new Promise<string>(resolve => {
			let settled = false;
			const count = Math.max(1, Math.min(6, Number.isInteger(request.stepCount) ? request.stepCount! : 1));
			const index = Math.max(0, Math.min(count - 1, Number.isInteger(request.stepIndex) ? request.stepIndex! : 0));
			const from = this.lastControl && this.lastControl.index + 1 === index && Date.now() - this.lastControl.time < 1500 ? this.lastControl.at : undefined;
			this.lastControl = undefined;
			const finish = (result: string) => {
				if (settled) { return; }
				settled = true;
				if (result === 'clicked' && guide.pointerPosition && index + 1 < count) {
					this.lastControl = { at: guide.pointerPosition, index, time: Date.now() };
				}
				resolve(result); store.dispose();
			};
			store.add(toDisposable(() => finish('cancelled')));
			const typing = target!.tagName === 'INPUT' || target!.tagName === 'TEXTAREA' || request.target === 'quickInput' || request.target === 'settingsSearch';
			const guide = store.add(new MarginControlGuide(this.layoutService.getContainer(window), locate, {
				title: request.title?.slice(0, 120) ?? localize('margin.tryControl', "Try This Control"),
				action: request.action?.slice(0, 500) ?? '',
				explanation: request.explanation?.slice(0, 1600) ?? '',
				stepIndex: index, stepCount: count, typing,
				placement: isPanel || request.target === 'statusBar' ? 'above' : below.has(request.target) ? 'below' : 'right'
			}, this.accessibilityService, finish, () => {
				const editor = getCodeEditor(this.editorService.activeTextEditorControl);
				if (editor?.getDomNode()?.ownerDocument !== window.document) { return false; }
				editor.focus(); return editor.hasTextFocus();
			}, from));
			store.add(this.layoutService.onDidLayoutContainer(() => guide.scheduleLayout()));
		});
	}
}

registerWorkbenchContribution2(MarginWorkbenchContribution.ID, MarginWorkbenchContribution, WorkbenchPhase.AfterRestored);
