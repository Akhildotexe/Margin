/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { getActiveWindow } from '../../../../base/browser/dom.js';
import { timeout } from '../../../../base/common/async.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { Range } from '../../../../editor/common/core/range.js';
import { localize } from '../../../../nls.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { SpotlightOverlay } from '../../onboarding/browser/spotlight/spotlightOverlay.js';
import { findOnboardingTarget } from '../../onboarding/browser/spotlight/onboardingTarget.js';
import { MarginGuidance, MarginHint } from './marginHint.js';
import './margin.css';

interface MarginTarget {
	action?: string;
	stepIndex?: number;
	stepCount?: number;
	target: 'explorer' | 'search' | 'sourceControl' | 'debug' | 'extensions' | 'terminal' | 'problems' | 'tutor';
	title?: string;
	explanation?: string;
}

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
	private hint?: MarginHint;
	private hintKey = '';
	private updateAnchor?: (range: Range, explanation: string) => void;

	constructor(
		@IEditorService private readonly editorService: IEditorService,
		@ICommandService private readonly commandService: ICommandService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IHoverService private readonly hoverService: IHoverService,
		@IAccessibilityService private readonly accessibilityService: IAccessibilityService,
	) {
		super();
		this._register(CommandsRegistry.registerCommand('margin.internal.annotate', (_accessor, guide: MarginGuidance) => this.annotate(guide)));
		this._register(CommandsRegistry.registerCommand('margin.internal.clear', () => { this.annotation.clear(); this.spotlight.clear(); }));
		this._register(CommandsRegistry.registerCommand('margin.internal.pointAt', (_accessor, target: MarginTarget) => this.pointAt(target)));
		this._register(this.editorService.onDidActiveEditorChange(() => { this.annotation.clear(); this.spotlight.clear(); }));
	}

	/** Rejects stale context; the floating bubble never reflows or edits source. */
	private annotate(guide: MarginGuidance): boolean {
		const editor = getCodeEditor(this.editorService.activeTextEditorControl);
		const model = editor?.getModel();
		if (!editor || !model || !guide || model.uri.toString() !== guide.uri || model.getVersionId() !== guide.version
			|| !Number.isInteger(guide.line) || guide.line < 1 || guide.line > model.getLineCount()
			|| typeof guide.title !== 'string' || typeof guide.explanation !== 'string' || typeof guide.action !== 'string') {
			this.annotation.clear(); return false;
		}
		const end = Math.max(guide.line, Math.min(Number.isInteger(guide.endLine) ? guide.endLine : guide.line, model.getLineCount()));
		const range = new Range(guide.line, 1, end, model.getLineMaxColumn(end));
		const key = guide.uri + ':' + guide.version;
		if (this.hint && this.hintKey === key) {
			this.updateAnchor?.(range, guide.explanation); this.hint.update(guide);
		} else {
			this.annotation.clear();
			const store = new DisposableStore(); this.annotation.value = store;
			const decoration = editor.createDecorationsCollection();
			this.updateAnchor = (range, explanation) => decoration.set([{
				range, options: { description: 'margin-teaching-anchor', isWholeLine: true,
					className: 'margin-teaching-line', linesDecorationsClassName: 'margin-teaching-gutter',
					hoverMessage: { value: explanation.slice(0, 1200), isTrusted: false } }
			}]);
			store.add(toDisposable(() => { decoration.clear(); this.hint = undefined; this.hintKey = ''; this.updateAnchor = undefined; }));
			this.updateAnchor(range, guide.explanation);
			this.hint = store.add(new MarginHint(editor, guide, this.commandService, this.hoverService, this.accessibilityService, () => this.annotation.clear()));
			this.hintKey = key;
			store.add(editor.onDidChangeModelContent(() => this.annotation.clear()));
			store.add(editor.onDidChangeModel(() => this.annotation.clear()));
		}
		if (guide.reveal) { editor.revealRangeInCenterIfOutsideViewport(range); }
		return true;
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
