/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { localize } from '../../../../nls.js';
import { prepare, layout as measureText } from './pretext/pretext.js';
import { overlaps, placeHint, PopupRect } from './marginPlacement.js';

export interface MarginGuidance {
	uri: string; version: number; line: number; endLine: number;
	title: string; explanation: string; action: string;
	mode: 'watch' | 'guide'; reveal?: boolean; compact?: boolean; success?: boolean;
	stepIndex?: number; stepCount?: number;
}

/** A non-modal companion bubble. It never adds view zones or takes editor focus. */
export class MarginHint extends Disposable {
	private readonly root = $('.margin-hint');
	private readonly surface = append(this.root, $('.margin-hint-surface'));
	private readonly content = append(this.root, $('.margin-hint-content'));
	private readonly header = append(this.content, $('.margin-hint-header'));
	private readonly mark = append(this.header, $('.margin-hint-mark'));
	private readonly identity = append(this.header, $('span.margin-hint-identity'));
	private readonly location: HTMLButtonElement;
	private readonly fold: HTMLButtonElement;
	private readonly body = append(this.content, $('.margin-hint-body'));
	private readonly title = append(this.body, $('strong.margin-hint-title'));
	private readonly action = append(this.body, $('p.margin-hint-action'));
	private readonly explanation = append(this.body, $('p.margin-hint-explanation'));
	private readonly footer = append(this.content, $('.margin-hint-footer'));
	private readonly why: HTMLButtonElement;
	private readonly more: HTMLButtonElement;
	private readonly pill: HTMLButtonElement;
	private readonly animations = new Set<Animation>();
	private guide: MarginGuidance;
	private expanded = false;
	private folded = false;
	private closing = false;
	private gone = false;
	private rect?: PopupRect;
	private sourceLineVisible = true;

	constructor(
		private readonly editor: ICodeEditor,
		guide: MarginGuidance,
		private readonly commands: ICommandService,
		private readonly hover: IHoverService,
		private readonly accessibility: IAccessibilityService,
		private readonly dismiss: () => void,
	) {
		super(); this.guide = guide;
		this.root.setAttribute('role', 'complementary');
		this.root.setAttribute('aria-label', localize('margin.companion', "Margin Tutor"));
		this.identity.textContent = localize('margin.name', "Margin");
		this.mark.setAttribute('aria-hidden', 'true');
		const svg = this.root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		const check = this.root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path');
		check.setAttribute('d', 'M6 12.5 10 16.5 18 8'); svg.append(check); this.mark.append(svg);
		this.location = this.button(this.header, 'margin-hint-location', '', () => {
			this.editor.revealLineInCenterIfOutsideViewport(this.guide.line);
			this.editor.setPosition({ lineNumber: this.guide.line, column: 1 }); this.editor.focus(); this.layout();
		});
		this.fold = this.button(this.header, 'margin-hint-icon codicon codicon-chevron-down', localize('margin.fold', "Minimize Hint"), () => this.setFolded(true), true);
		this.button(this.header, 'margin-hint-icon codicon codicon-close', localize('margin.dismiss', "Dismiss Hint"), () => this.exit(() => { this.dismiss(); void this.commands.executeCommand('margin.dismissHint'); }), true);
		this.body.setAttribute('aria-live', 'polite');
		this.body.setAttribute('aria-atomic', 'true');
		this.why = this.button(this.footer, 'margin-hint-button', localize('margin.why', "Why?"), () => {
			this.transition(() => { this.expanded = !this.expanded; this.render(); });
		});
		this.more = this.button(this.footer, 'margin-hint-button primary', localize('margin.another', "Another Hint"), () => { void this.commands.executeCommand('margin.moreHint'); });
		this.button(this.footer, 'margin-hint-button quiet', localize('margin.pause', "Pause"), () => this.exit(() => { void this.commands.executeCommand('margin.toggleLive'); }));
		this.pill = this.button(this.root, 'margin-hint-pill', '', () => this.setFolded(false));
		this.pill.hidden = true;
		const overlay = { getId: () => 'margin.companion-hint', getDomNode: () => this.root, getPosition: () => null };
		this.editor.addOverlayWidget(overlay);
		this._register(toDisposable(() => { this.gone = true; this.stopAnimations(); this.editor.removeOverlayWidget(overlay); }));
		this._register(this.editor.onDidLayoutChange(() => { this.measure(); this.layout(); }));
		this._register(this.editor.onDidScrollChange(() => this.layout()));
		this._register(this.editor.onDidChangeCursorPosition(() => {
			const caret = this.caret();
			if (!this.folded && caret && this.rect && overlaps(caret, this.rect)) { this.setFolded(true, false); }
		}));
		this._register(addDisposableListener(this.root, EventType.KEY_DOWN, (event: KeyboardEvent) => {
			if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.setFolded(true); this.editor.focus(); }
		}));
		this._register(this.accessibility.onDidChangeReducedMotion(() => { this.stopAnimations(); }));
		this._register(this.accessibility.onDidChangeReducedTransparency(() => this.updateTransparency()));
		this.updateTransparency(); this.render();
		this.animate(this.root, [{ opacity: 0, transform: 'translateY(6px) scale(.965)' }, { opacity: 1, transform: 'none' }], 260, 'cubic-bezier(.16,1,.3,1)');
		this.animate(this.mark, [{ transform: 'scale(.7)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 340, 'cubic-bezier(.22,1,.36,1)', 35);
	}

	update(guide: MarginGuidance): void {
		if (this.closing) { return; }
		this.transition(() => { this.guide = guide; this.expanded = false; this.folded = false; this.render(); });
	}

	private button(parent: HTMLElement, className: string, label: string, handler: () => void, icon = false): HTMLButtonElement {
		const button = append(parent, $<HTMLButtonElement>('button.' + className.split(' ').join('.')));
		button.type = 'button';
		if (!icon) { button.textContent = label; }
		if (label) { button.setAttribute('aria-label', label); }
		if (icon) { this._register(this.hover.setupDelayedHover(button, { content: label })); }
		this._register(addDisposableListener(button, EventType.CLICK, handler));
		return button;
	}

	private render(): void {
		this.root.classList.toggle('success', !!this.guide.success);
		this.root.classList.toggle('folded', this.folded);
		this.content.hidden = this.folded; this.pill.hidden = !this.folded;
		this.title.textContent = this.guide.title.slice(0, 120);
		this.action.textContent = this.guide.action.slice(0, 500);
		this.explanation.textContent = this.guide.explanation.slice(0, 1600);
		this.explanation.hidden = !this.expanded;
		this.why.textContent = this.expanded ? localize('margin.less', "Less Detail") : localize('margin.why', "Why?");
		this.why.setAttribute('aria-label', this.why.textContent);
		this.why.setAttribute('aria-expanded', String(this.expanded));
		this.more.hidden = !!this.guide.success;
		this.location.textContent = localize('margin.line', "Line {0}", this.guide.line);
		this.location.setAttribute('aria-label', localize('margin.goToLine', "Go to Line {0}", this.guide.line));
		this.identity.textContent = this.guide.success ? localize('margin.progress', "Progress") : this.guide.mode === 'guide' && this.guide.stepCount
			? localize('margin.step', "Step {0} of {1}", (this.guide.stepIndex || 0) + 1, this.guide.stepCount) : localize('margin.name', "Margin");
		this.pill.textContent = localize('margin.folded', "Hint · Line {0}", this.guide.line);
		this.pill.setAttribute('aria-label', localize('margin.unfold', "Show Hint for Line {0}", this.guide.line));
		this.measure(); this.layout();
	}

	private measure(): void {
		const info = this.editor.getLayoutInfo();
		const available = Math.max(120, info.width - info.contentLeft - info.verticalScrollbarWidth - 32);
		if (!this.folded && (available < 240 || info.height < 180)) { this.folded = true; this.render(); return; }
		const width = Math.min(this.folded ? 150 : 352, available);
		this.root.style.width = `${width}px`;
		this.content.style.maxHeight = `${Math.max(96, Math.min(410, info.height - 32))}px`;
		if (this.folded) { return; }
		const style = this.root.ownerDocument.defaultView!.getComputedStyle(this.action);
		const font = `${style.fontSize} ${style.fontFamily}`;
		// Prepare once per text/font and reuse arithmetic layout on editor resize.
		for (const element of [this.action, this.explanation]) {
			const key = font + element.textContent;
			let prepared = this.measurements.get(key);
			try {
				if (!prepared) { prepared = prepare(element.textContent || '', font); this.measurements.set(key, prepared); }
				element.style.minHeight = `${measureText(prepared, Math.max(60, width - 32), 20).height}px`;
			} catch { element.style.minHeight = ''; }
		}
	}
	private readonly measurements = new Map<string, ReturnType<typeof prepare>>();

	private caret(): PopupRect | undefined {
		const position = this.editor.getPosition(); const caret = position && this.editor.getScrolledVisiblePosition(position);
		return caret ? { x: caret.left - 12, y: caret.top - 6, width: 32, height: caret.height + 12 } : undefined;
	}

	private layout(): void {
		const info = this.editor.getLayoutInfo(); const model = this.editor.getModel();
		if (!model) { return; }
		const bounds = { x: info.contentLeft + 12, y: 12, width: Math.max(120, info.width - info.contentLeft - info.verticalScrollbarWidth - 32), height: Math.max(64, info.height - 28) };
		const anchorPosition = this.editor.getScrolledVisiblePosition({ lineNumber: this.guide.line, column: 1 });
		this.sourceLineVisible = !!anchorPosition && anchorPosition.top >= 0 && anchorPosition.top < info.height;
		const anchor = this.sourceLineVisible && anchorPosition ? { x: anchorPosition.left, y: anchorPosition.top, width: 1, height: anchorPosition.height } : undefined;
		const source: PopupRect[] = [];
		for (const range of this.editor.getVisibleRanges()) {
			for (let line = range.startLineNumber; line <= range.endLineNumber; line++) {
				const start = this.editor.getScrolledVisiblePosition({ lineNumber: line, column: 1 });
				const end = this.editor.getScrolledVisiblePosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
				if (start && end) { source.push({ x: info.contentLeft, y: start.top, width: Math.max(0, end.left - info.contentLeft + 24), height: Math.max(start.height, end.top - start.top + end.height) }); }
			}
		}
		const next = placeHint(bounds, this.root.offsetWidth, this.root.offsetHeight, anchor, source, this.caret());
		this.rect = next;
		this.root.style.left = `${next.x}px`; this.root.style.top = `${next.y}px`;
		this.root.style.transformOrigin = anchor && next.y >= anchor.y ? 'top right' : 'bottom right';
		this.root.classList.toggle('docked', !this.sourceLineVisible || this.folded);
		this.location.title = this.sourceLineVisible ? '' : localize('margin.offscreen', "The hint’s source line is outside the current view");
	}

	private setFolded(folded: boolean, animate = true): void {
		if (folded === this.folded) { return; }
		const heldFocus = this.root.contains(this.root.ownerDocument.activeElement);
		const update = () => { this.folded = folded; this.render(); };
		if (animate) { this.transition(update); } else { this.stopAnimations(); update(); }
		if (heldFocus) { (folded ? this.pill : this.fold).focus(); }
	}

	/** The backplate morphs independently; text crossfades at its final readable size. */
	private transition(update: () => void): void {
		this.stopAnimations(); const before = this.rect; update(); const after = this.rect;
		if (!before || !after) { return; }
		this.animate(this.root, [{ transform: `translate(${before.x - after.x}px, ${before.y - after.y}px)` }, { transform: 'none' }], 280, 'cubic-bezier(.22,1,.36,1)');
		this.animate(this.surface, [{ transform: `scale(${before.width / after.width}, ${before.height / after.height})` }, { transform: 'none' }], 280, 'cubic-bezier(.22,1,.36,1)');
		this.animate(this.folded ? this.pill : this.content, [{ opacity: 0, transform: 'translateY(2px)' }, { opacity: 1, transform: 'none' }], 170, 'cubic-bezier(.25,1,.5,1)', 45);
	}

	private animate(node: HTMLElement, frames: Keyframe[], duration: number, easing: string, delay = 0): Animation | undefined {
		if (this.accessibility.isMotionReduced()) { return; }
		const animation = node.animate(frames, { duration, easing, delay, fill: 'backwards' });
		this.animations.add(animation);
		void animation.finished.then(() => this.animations.delete(animation), () => this.animations.delete(animation));
		return animation;
	}
	private stopAnimations(): void { for (const animation of this.animations) { animation.cancel(); } this.animations.clear(); }
	private updateTransparency(): void { this.root.classList.toggle('opaque', this.accessibility.isTransparencyReduced()); }
	private exit(done: () => void): void {
		if (this.closing) { return; } this.closing = true; this.stopAnimations();
		if (this.root.contains(this.root.ownerDocument.activeElement)) { this.editor.focus(); }
		this.root.inert = true;
		const animation = this.animate(this.root, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(3px) scale(.985)' }], 140, 'cubic-bezier(.4,0,1,1)');
		const finish = () => { if (!this.gone) { done(); } };
		if (animation) { void animation.finished.then(finish, finish); } else { finish(); }
	}
}
