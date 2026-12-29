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
import { localize } from '../../../../nls.js';
import { IContextKeyService, RawContextKey } from '../../../../platform/contextkey/common/contextkey.js';
import { KeybindingsRegistry, KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { IClipboardService } from '../../../../platform/clipboard/common/clipboardService.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { SpotlightOverlay } from '../../onboarding/browser/spotlight/spotlightOverlay.js';
import { findOnboardingTarget } from '../../onboarding/browser/spotlight/onboardingTarget.js';
import { MarginGuidance, MarginHint } from './marginHint.js';
import { MarginPill, MarginStatus, marginStates } from './marginPill.js';
import './margin.css';

interface MarginTarget {
	action?: string;
	stepIndex?: number;
	stepCount?: number;
	target: 'explorer' | 'search' | 'sourceControl' | 'debug' | 'extensions' | 'terminal' | 'problems' | 'tutor';
	title?: string;
	explanation?: string;
}

const MarginHintFocused = new RawContextKey<boolean>('marginHintFocused', false, localize('margin.hintFocused', "Whether keyboard focus is inside the Margin companion card"));

const targets: Record<MarginTarget['target'], string> = {
	explorer: 'workbench.view.explorer', search: 'workbench.view.search',
	sourceControl: 'workbench.view.scm', debug: 'workbench.view.debug',
	extensions: 'workbench.view.extensions', terminal: 'terminal',
	problems: 'workbench.panel.markers', tutor: 'workbench.view.extension.margin-coach'
};

/** Adds contextual teaching to the real workbench while keeping editor ownership intact. */
class MarginWorkbenchContribution extends Disposable {
	static readonly ID = 'workbench.contrib.margin';
	private readonly annotation = this._register(new MutableDisposable<DisposableStore>());
	private readonly spotlight = this._register(new MutableDisposable<DisposableStore>());
	private readonly pillStore = this._register(new MutableDisposable<DisposableStore>());
	private hint?: MarginHint;
	private hintUri = '';
	private setRange?: (range: Range, explanation: string) => void;
	private pill?: MarginPill;
	private status: MarginStatus = { state: 'idle' };
	private readonly hintFocused: ReturnType<typeof MarginHintFocused.bindTo>;

	constructor(
		@IEditorService private readonly editorService: IEditorService,
		@ICommandService private readonly commandService: ICommandService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IHoverService private readonly hoverService: IHoverService,
		@IAccessibilityService private readonly accessibilityService: IAccessibilityService,
		@IClipboardService private readonly clipboardService: IClipboardService,
		@IContextKeyService contextKeyService: IContextKeyService,
	) {
		super();
		this.hintFocused = MarginHintFocused.bindTo(contextKeyService);
		// Escape must reach the card even when the workbench dispatcher would otherwise claim it.
		this._register(KeybindingsRegistry.registerCommandAndKeybindingRule({
			id: 'margin.hint.fold', weight: KeybindingWeight.WorkbenchContrib + 100, when: MarginHintFocused, primary: KeyCode.Escape,
			handler: () => this.hint?.foldAndReturn()
		}));
		this._register(CommandsRegistry.registerCommand('margin.internal.annotate', (_accessor, guide: MarginGuidance) => this.annotate(guide)));
		this._register(CommandsRegistry.registerCommand('margin.internal.clear', () => { this.annotation.clear(); this.spotlight.clear(); }));
		this._register(CommandsRegistry.registerCommand('margin.internal.settle', (_accessor, args?: { dismiss?: boolean }) => this.settle(args)));
		this._register(CommandsRegistry.registerCommand('margin.internal.status', (_accessor, status: MarginStatus) => this.setStatus(status)));
		this._register(CommandsRegistry.registerCommand('margin.internal.pointAt', (_accessor, target: MarginTarget) => this.pointAt(target)));
		this._register(this.editorService.onDidActiveEditorChange(() => { this.annotation.clear(); this.spotlight.clear(); this.attachPill(); }));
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
			const hint = store.add(new MarginHint(editor, guide, this.commandService, this.hoverService, this.accessibilityService, this.clipboardService, () => this.annotation.clear(), focused => this.hintFocused.set(focused)));
			this.hint = hint; this.hintUri = guide.uri; this.pill?.setHidden(true);
			store.add(toDisposable(() => { decoration.clear(); this.hint = undefined; this.hintUri = ''; this.setRange = undefined; this.pill?.setHidden(false); }));
			store.add(editor.onDidChangeModel(() => this.annotation.clear()));
			// Edits keep the card: the decoration tracks the line and the tutor confirms after the pause.
			store.add(editor.onDidChangeModelContent(() => {
				const current = editor.getModel(); const tracked = decoration.getRange(0);
				if (!current || !tracked) { this.annotation.clear(); return; }
				const line = this.relocate(current, tracked, hint.quote);
				if (tracked.startLineNumber !== line || tracked.endLineNumber !== line) { setRange(new Range(line, 1, line, current.getLineMaxColumn(line)), hint.explanationText); }
				hint.setLine(line); hint.setPending(true);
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
		this.status = { state: status.state }; this.pill?.setStatus(this.status);
	}

	private attachPill(): void {
		const editor = getCodeEditor(this.editorService.activeTextEditorControl);
		if (!editor || !editor.getModel()) { this.pillStore.clear(); return; }
		if (this.pill?.editor === editor) { return; }
		this.pillStore.clear();
		const store = new DisposableStore(); this.pillStore.value = store;
		const pill = store.add(new MarginPill(editor, this.commandService, this.hoverService, this.accessibilityService));
		this.pill = pill; pill.setStatus(this.status); pill.setHidden(!!this.hint);
		store.add(toDisposable(() => { if (this.pill === pill) { this.pill = undefined; } }));
		store.add(editor.onDidChangeModel(() => this.attachPill()));
	}

	/** Uses upstream's spotlight renderer and owner-marked controls, never guessed coordinates. */
	private async pointAt(request: MarginTarget): Promise<string> {
		this.spotlight.clear();
		if (!request || !Object.hasOwn(targets, request.target)) { return 'unavailable'; }
		const window = getActiveWindow();
		const isPanel = request.target === 'terminal' || request.target === 'problems';
		this.layoutService.setPartHidden(false, isPanel ? Parts.PANEL_PART : request.target === 'tutor' ? Parts.AUXILIARYBAR_PART : Parts.ACTIVITYBAR_PART);
		const store = new DisposableStore();
		this.spotlight.value = store;
		let cancelled = false;
		store.add(toDisposable(() => { cancelled = true; }));
		let target = findOnboardingTarget(window, `margin.${targets[request.target]}`);
		for (let i = 0; !target && !cancelled && i < 30; i++) {
			await timeout(50);
			target = findOnboardingTarget(window, `margin.${targets[request.target]}`);
		}
		if (!target || cancelled) { store.dispose(); return 'unavailable'; }
		const overlay = store.add(new SpotlightOverlay(this.layoutService.getContainer(window)));
		store.add(this.layoutService.onDidLayoutContainer(() => overlay.scheduleLayout()));
		return new Promise<string>(resolve => {
			let settled = false;
			const finish = (result: string) => { if (!settled) { settled = true; resolve(result); store.dispose(); } };
			store.add(toDisposable(() => finish('cancelled')));
			store.add(overlay.onDidClickNext(source => finish(source === 'target' ? 'clicked' : 'acknowledged')));
			store.add(overlay.onDidSkip(() => finish('cancelled')));
			const count = Math.max(1, Math.min(6, Number.isInteger(request.stepCount) ? request.stepCount! : 1));
			const index = Math.max(0, Math.min(count - 1, Number.isInteger(request.stepIndex) ? request.stepIndex! : 0));
			overlay.show(target, {
				title: request.title?.slice(0, 120) ?? localize('margin.tryControl', "Try This Control"),
				description: [request.explanation?.slice(0, 1600), request.action?.slice(0, 500), localize('margin.dismissSpotlight', "Press Escape to dismiss this guide.")].filter(Boolean).join(' '),
				stepIndex: index, stepCount: count, canGoBack: false, isLastStep: index === count - 1
			}, { allowTargetInteraction: true, advanceOnTargetClick: true, placement: isPanel ? 'above' : 'right' });
		});
	}
}

registerWorkbenchContribution2(MarginWorkbenchContribution.ID, MarginWorkbenchContribution, WorkbenchPhase.AfterRestored);
