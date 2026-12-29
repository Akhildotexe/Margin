/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType, getActiveWindow } from '../../../../base/browser/dom.js';
import { timeout } from '../../../../base/common/async.js';
import { Disposable, DisposableStore, MutableDisposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { Button } from '../../../../base/browser/ui/button/button.js';
import { getCodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { Range } from '../../../../editor/common/core/range.js';
import { localize } from '../../../../nls.js';
import { CommandsRegistry, ICommandService } from '../../../../platform/commands/common/commands.js';
import { defaultButtonStyles } from '../../../../platform/theme/browser/defaultStyles.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { IWorkbenchLayoutService, Parts } from '../../../services/layout/browser/layoutService.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { SpotlightOverlay } from '../../onboarding/browser/spotlight/spotlightOverlay.js';
import { findOnboardingTarget } from '../../onboarding/browser/spotlight/onboardingTarget.js';
import './margin.css';

interface MarginGuidance {
	uri: string;
	version: number;
	line: number;
	endLine: number;
	title: string;
	explanation: string;
	action: string;
	mode: 'watch' | 'guide';
	reveal?: boolean;
	compact?: boolean;
	success?: boolean;
	stepIndex?: number;
	stepCount?: number;
}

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

	constructor(
		@IEditorService private readonly editorService: IEditorService,
		@ICommandService private readonly commandService: ICommandService,
		@IWorkbenchLayoutService private readonly layoutService: IWorkbenchLayoutService,
		@IHoverService private readonly hoverService: IHoverService,
	) {
		super();
		this._register(CommandsRegistry.registerCommand('margin.internal.annotate', (_accessor, guide: MarginGuidance) => this.annotate(guide)));
		this._register(CommandsRegistry.registerCommand('margin.internal.clear', () => { this.annotation.clear(); this.spotlight.clear(); }));
		this._register(CommandsRegistry.registerCommand('margin.internal.pointAt', (_accessor, target: MarginTarget) => this.pointAt(target)));
		this._register(this.editorService.onDidActiveEditorChange(() => { this.annotation.clear(); this.spotlight.clear(); }));
	}

	/** Rejects annotations for a stale version or another document. Never edits source. */
	private annotate(guide: MarginGuidance): boolean {
		this.annotation.clear();
		const editor = getCodeEditor(this.editorService.activeTextEditorControl);
		const model = editor?.getModel();
		if (!editor || !model || !guide || model.uri.toString() !== guide.uri || model.getVersionId() !== guide.version
			|| !Number.isInteger(guide.line) || guide.line < 1 || guide.line > model.getLineCount()
			|| typeof guide.title !== 'string' || typeof guide.explanation !== 'string' || typeof guide.action !== 'string') {
			return false;
		}
		const store = new DisposableStore();
		this.annotation.value = store;
		const end = Math.max(guide.line, Math.min(Number.isInteger(guide.endLine) ? guide.endLine : guide.line, model.getLineCount()));
		const range = new Range(guide.line, 1, end, model.getLineMaxColumn(end));
		const decoration = editor.createDecorationsCollection([{
			range, options: {
				description: 'margin-teaching-anchor', isWholeLine: true,
				className: 'margin-teaching-line', linesDecorationsClassName: 'margin-teaching-gutter',
				hoverMessage: { value: guide.explanation.slice(0, 1200), isTrusted: false }
			}
		}]);
		store.add(toDisposable(() => decoration.clear()));
		const zone = $('.margin-coach-zone');
		const card = append(zone, $('.margin-coach-card'));
		card.classList.toggle('compact', !!guide.compact);
		card.classList.toggle('success', !!guide.success);
		card.setAttribute('role', 'complementary');
		card.setAttribute('aria-label', localize('margin.inline.label', "Margin Tutor"));
		const header = append(card, $('.margin-coach-heading'));
		append(header, $('span.codicon.codicon-lightbulb')).setAttribute('aria-hidden', 'true');
		append(header, $('strong')).textContent = guide.title.slice(0, 120);
		const label = append(header, $('span.margin-coach-source'));
		label.textContent = guide.success ? localize('margin.progress', "Progress") : guide.mode === 'guide' && guide.stepCount
			? localize('margin.stepCount', "Step {0} of {1}", (guide.stepIndex || 0) + 1, guide.stepCount)
			: localize('margin.smallHint', "Small Hint");
		const close = append(header, $('button.margin-coach-close.codicon.codicon-close'));
		close.setAttribute('aria-label', localize('margin.dismiss', "Dismiss Guidance"));
		store.add(this.hoverService.setupDelayedHover(close, { content: localize('margin.dismiss', "Dismiss Guidance") }));
		store.add(addDisposableListener(close, EventType.CLICK, () => { this.annotation.clear(); void this.commandService.executeCommand('margin.dismissHint'); }));
		const explanation = append(card, $('p'));
		explanation.textContent = guide.explanation.slice(0, 1600);
		explanation.hidden = !!guide.compact;
		const action = append(card, $('p.margin-coach-action'));
		action.textContent = guide.action.slice(0, 500);
		const buttons = append(card, $('.margin-coach-actions'));
		const why = store.add(new Button(buttons, { ...defaultButtonStyles, secondary: true }));
		why.label = explanation.hidden ? localize('margin.why', "Why?") : localize('margin.less', "Less Detail");
		why.element.setAttribute('aria-expanded', String(!explanation.hidden));
		store.add(why.onDidClick(() => {
			explanation.hidden = !explanation.hidden;
			why.label = explanation.hidden ? localize('margin.why', "Why?") : localize('margin.less', "Less Detail");
			why.element.setAttribute('aria-expanded', String(!explanation.hidden));
			resize();
		}));
		for (const [label, command] of [
			[localize('margin.hint', "Another Hint"), 'margin.moreHint'],
			[localize('margin.pause', "Pause Tutor"), 'margin.toggleLive']
		] as const) {
			if (guide.success && command === 'margin.moreHint') { continue; }
			const button = store.add(new Button(buttons, { ...defaultButtonStyles, secondary: true }));
			button.label = label;
			store.add(button.onDidClick(() => this.commandService.executeCommand(command)));
		}
		let zoneId = '';
		// Reserve space with a view zone, but render interactive content as an overlay.
		// Monaco intentionally hides raw view zones from assistive technology.
		zone.style.position = 'absolute';
		const overlay = { getId: () => 'margin.inline-tutor', getDomNode: () => zone, getPosition: () => null };
		editor.addOverlayWidget(overlay);
		store.add(toDisposable(() => editor.removeOverlayWidget(overlay)));
		const viewZone = { afterLineNumber: end, heightInPx: guide.compact ? 120 : 180, domNode: $('.margin-coach-spacer'),
			onDomNodeTop: (top: number) => { zone.style.top = `${top}px`; } };
		const resize = () => {
			const height = Math.min(360, Math.max(100, card.scrollHeight + 16));
			if (height !== viewZone.heightInPx && zoneId) { viewZone.heightInPx = height; editor.changeViewZones(accessor => accessor.layoutZone(zoneId)); }
		};
		const layout = () => { const info = editor.getLayoutInfo(); zone.style.left = `${info.contentLeft}px`; zone.style.width = `${info.contentWidth}px`; resize(); };
		store.add(editor.onDidLayoutChange(layout)); layout();
		editor.changeViewZones(accessor => { zoneId = accessor.addZone(viewZone); });
		const observer = new ResizeObserver(() => resize()); observer.observe(card);
		store.add(toDisposable(() => observer.disconnect()));
		resize();
		store.add(toDisposable(() => editor.changeViewZones(accessor => accessor.removeZone(zoneId))));
		// A keystroke invalidates the range immediately; the tutor re-evaluates after a pause.
		store.add(editor.onDidChangeModelContent(() => this.annotation.clear()));
		store.add(editor.onDidChangeModel(() => this.annotation.clear()));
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
