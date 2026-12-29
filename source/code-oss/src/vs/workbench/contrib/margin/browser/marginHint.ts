/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType, trackFocus } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { ICodeEditor, IOverlayWidget } from '../../../../editor/browser/editorBrowser.js';
import { EditorOption } from '../../../../editor/common/config/editorOptions.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { IClipboardService } from '../../../../platform/clipboard/common/clipboardService.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { localize } from '../../../../nls.js';
import { overlaps, PopupRect } from './marginPlacement.js';

export interface MarginGuidance {
	uri: string; version: number; line: number; endLine: number;
	title: string; explanation: string; action: string; code?: string; quote?: string;
	mode: 'watch' | 'guide'; reveal?: boolean; compact?: boolean; success?: boolean;
	stepIndex?: number; stepCount?: number;
}

type AnimationGroup = 'move' | 'pointer' | 'content' | 'exit';
const settle = 'cubic-bezier(.22,1,.36,1)';

/**
 * A non-modal companion: a small cursor that rests on the target line and a card beside it
 * with the answer. It never adds view zones, never edits source and never takes editor focus
 * on its own. Scrolling repositions it with two position lookups; placement is chosen once per
 * step so the card does not wander while the learner types.
 */
export class MarginHint extends Disposable {
	private readonly root = $('.margin-hint');
	private readonly surface = append(this.root, $('.margin-hint-surface'));
	private readonly content = append(this.root, $('.margin-hint-content'));
	private readonly header = append(this.content, $('.margin-hint-header'));
	private readonly mark = append(this.header, $('.margin-hint-mark'));
	private readonly identity = append(this.header, $('span.margin-hint-identity'));
	private readonly dots = append(this.header, $('.margin-hint-dots'));
	private readonly checking = append(this.header, $('span.margin-hint-checking'));
	private readonly location: HTMLButtonElement;
	private readonly fold: HTMLButtonElement;
	private readonly body = append(this.content, $('.margin-hint-body'));
	private readonly title = append(this.body, $('strong.margin-hint-title'));
	private readonly action = append(this.body, $('p.margin-hint-action'));
	private readonly codeBlock = append(this.body, $('.margin-hint-code'));
	private readonly codeHeader = append(this.codeBlock, $('.margin-hint-code-header'));
	private readonly codeLabel = append(this.codeHeader, $('span'));
	private readonly copy: HTMLButtonElement;
	private readonly code = append(this.codeBlock, $('pre'));
	private readonly explanation = append(this.body, $('p.margin-hint-explanation'));
	private readonly footer = append(this.content, $('.margin-hint-footer'));
	private readonly why: HTMLButtonElement;
	private readonly more: HTMLButtonElement;
	private readonly skip: HTMLButtonElement;
	private readonly pill: HTMLButtonElement;
	private readonly pointer = $('.margin-pointer');
	private readonly ring = append(this.pointer, $('.margin-pointer-ring'));
	private readonly animations = new Map<Animation, AnimationGroup>();
	private guide: MarginGuidance;
	private line: number;
	private side: 'beside' | 'below' = 'beside';
	private expanded = false;
	private folded = false;
	private pending = false;
	private closing = false;
	private gone = false;
	private rect?: PopupRect;
	private pointerAt?: { x: number; y: number };
	private size = { width: 0, height: 0 };
	private copiedTimer?: ReturnType<typeof setTimeout>;
	private pendingTimer?: ReturnType<typeof setTimeout>;

	constructor(
		readonly editor: ICodeEditor,
		guide: MarginGuidance,
		private readonly commands: ICommandService,
		private readonly hover: IHoverService,
		private readonly accessibility: IAccessibilityService,
		private readonly clipboard: IClipboardService,
		private readonly dismiss: () => void,
		onDidChangeFocus?: (focused: boolean) => void,
	) {
		super(); this.guide = guide; this.line = guide.line;
		this.root.setAttribute('role', 'complementary');
		this.root.setAttribute('aria-label', localize('margin.companion', "Margin Tutor"));
		this.mark.setAttribute('aria-hidden', 'true');
		this.mark.append($('span.margin-hint-spark', undefined, '✦'));
		const doc = this.root.ownerDocument;
		const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
		svg.setAttribute('viewBox', '0 0 24 24');
		const check = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
		check.setAttribute('d', 'M6 12.5 10 16.5 18 8'); svg.append(check); this.mark.append(svg);
		this.dots.setAttribute('aria-hidden', 'true');
		this.checking.textContent = localize('margin.checking', "Checking your change…");
		this.location = this.button(this.header, 'margin-hint-location', '', () => {
			this.editor.revealLineInCenterIfOutsideViewport(this.line);
			this.editor.setPosition({ lineNumber: this.line, column: 1 }); this.editor.focus(); this.layout(true);
		});
		this.fold = this.button(this.header, 'margin-hint-icon codicon codicon-chevron-down', localize('margin.fold', "Minimize Hint"), () => this.setFolded(true), true);
		this.button(this.header, 'margin-hint-icon codicon codicon-close', localize('margin.dismiss', "Dismiss Hint"), () => this.exit(() => { this.dismiss(); void this.commands.executeCommand('margin.dismissHint'); }), true);
		this.body.setAttribute('aria-live', 'polite');
		this.body.setAttribute('aria-atomic', 'true');
		this.codeLabel.textContent = localize('margin.typeThis', "Type this");
		this.copy = this.button(this.codeHeader, 'margin-hint-icon margin-hint-copy codicon codicon-copy', localize('margin.copy', "Copy code"), () => this.copyCode(), true);
		this.why = this.button(this.footer, 'margin-hint-button', localize('margin.why', "Why?"), () => this.transition(() => { this.expanded = !this.expanded; this.render(); }));
		this.more = this.button(this.footer, 'margin-hint-button primary', localize('margin.another', "Another hint"), () => { void this.commands.executeCommand('margin.moreHint'); });
		this.skip = this.button(this.footer, 'margin-hint-button', localize('margin.skip', "Skip step"), () => { void this.commands.executeCommand('margin.skipStep'); });
		this.button(this.footer, 'margin-hint-button quiet', localize('margin.pause', "Pause"), () => this.exit(() => { void this.commands.executeCommand('margin.toggleLive'); }));
		this.pill = this.button(this.root, 'margin-hint-pill', '', () => this.setFolded(false));
		this.pill.hidden = true;
		this.pointer.setAttribute('aria-hidden', 'true');
		const cursor = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
		cursor.setAttribute('viewBox', '0 0 24 24');
		const shape = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
		shape.setAttribute('d', 'M5.5 3.2v16l4.2-3.8 2.7 5.9 2.8-1.3-2.6-5.8h5.6z'); cursor.append(shape); this.pointer.append(cursor);
		this.pointer.classList.add('hidden');
		const card: IOverlayWidget = { getId: () => 'margin.companion-hint', getDomNode: () => this.root, getPosition: () => null };
		const pointer: IOverlayWidget = { getId: () => 'margin.companion-pointer', getDomNode: () => this.pointer, getPosition: () => null };
		this.editor.addOverlayWidget(pointer);
		this.editor.addOverlayWidget(card);
		this._register(toDisposable(() => {
			this.gone = true; this.stopAnimations(); clearTimeout(this.copiedTimer); clearTimeout(this.pendingTimer);
			this.editor.removeOverlayWidget(card); this.editor.removeOverlayWidget(pointer);
		}));
		this._register(this.editor.onDidLayoutChange(() => { this.measure(); this.chooseSide(); this.layout(false); }));
		this._register(this.editor.onDidScrollChange(() => { this.stopAnimations('move'); this.stopAnimations('pointer'); this.layout(false); }));
		this._register(this.editor.onDidChangeCursorPosition(() => this.updateYield()));
		this._register(addDisposableListener(this.root, EventType.KEY_DOWN, (event: KeyboardEvent) => {
			if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.foldAndReturn(); }
		}));
		if (onDidChangeFocus) {
			const tracker = this._register(trackFocus(this.root));
			this._register(tracker.onDidFocus(() => onDidChangeFocus(true)));
			this._register(tracker.onDidBlur(() => onDidChangeFocus(false)));
			this._register(toDisposable(() => onDidChangeFocus(false)));
		}
		this._register(this.accessibility.onDidChangeReducedMotion(() => this.stopAnimations()));
		this._register(this.accessibility.onDidChangeReducedTransparency(() => this.updateTransparency()));
		const observer = new ResizeObserver(() => { if (!this.gone) { this.readSize(); this.layout(false); } });
		observer.observe(this.root);
		this._register(toDisposable(() => observer.disconnect()));
		this.updateTransparency(); this.render(); this.chooseSide(); this.layout(false);
		this.animate(this.root, [{ opacity: 0, transform: 'translateY(6px) scale(.97)' }, { opacity: 1, transform: 'none' }], 280, 'cubic-bezier(.16,1,.3,1)', 0, 'content');
		this.animate(this.mark, [{ transform: 'scale(.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 360, settle, 60, 'content');
		if (this.pointerAt) {
			this.animate(this.pointer, [{ opacity: 0, transform: 'translate(-10px, 8px) scale(.7)' }, { opacity: 1, transform: 'none' }], 420, settle, 0, 'pointer');
			this.ping(300);
		}
	}

	get quote(): string { return this.guide.quote?.trim() || ''; }
	get explanationText(): string { return this.guide.explanation; }

	/** A newer step for the same file: the card morphs in place and the cursor glides to its line. */
	update(guide: MarginGuidance): void {
		if (this.closing) { return; }
		const moved = guide.line !== this.line || !!guide.success !== !!this.guide.success;
		this.guide = guide; this.line = guide.line; this.setPending(false, false);
		this.transition(() => { this.expanded = false; this.folded = false; this.render(); this.chooseSide(); }, moved);
	}

	/** Edits moved the tracked source line; keep pointing at it without any request. */
	setLine(line: number): void {
		if (line === this.line) { return; }
		this.line = line; this.renderLocation(); this.layout(false);
	}

	/** The learner changed the file: keep the card readable and show that a check is on its way. */
	setPending(pending: boolean, render = true): void {
		clearTimeout(this.pendingTimer);
		if (pending === this.pending) { return; }
		this.pending = pending;
		if (pending) { this.pendingTimer = setTimeout(() => this.setPending(false), 45000); }
		if (render) { this.root.classList.toggle('pending', pending); this.checking.hidden = !pending || this.folded; }
	}

	/** The source the card described is gone; leave quietly. */
	fade(done: () => void): void { this.exit(done); }

	/** Escape from anywhere in the card: fold it and hand focus back to the source. */
	foldAndReturn(): void { this.setFolded(true); this.editor.focus(); }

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
		const guide = this.guide;
		const isGuide = guide.mode === 'guide' && !guide.success;
		this.root.classList.toggle('success', !!guide.success);
		this.root.classList.toggle('guide', isGuide);
		this.root.classList.toggle('folded', this.folded);
		this.root.classList.toggle('pending', this.pending);
		this.content.hidden = this.folded; this.pill.hidden = !this.folded;
		this.title.textContent = guide.title.slice(0, 120);
		this.action.textContent = guide.action.slice(0, 500);
		const code = (guide.code || '').trim();
		this.codeBlock.hidden = !code || !!guide.success;
		this.code.textContent = code.slice(0, 400);
		this.explanation.textContent = guide.explanation.slice(0, 1600);
		this.explanation.hidden = !this.expanded;
		this.why.textContent = this.expanded ? localize('margin.less', "Less") : localize('margin.why', "Why?");
		this.why.setAttribute('aria-label', this.why.textContent);
		this.why.setAttribute('aria-expanded', String(this.expanded));
		this.more.hidden = !!guide.success;
		this.skip.hidden = !isGuide;
		this.checking.hidden = !this.pending || this.folded;
		this.identity.textContent = guide.success ? localize('margin.progress', "Nice work") : isGuide && guide.stepCount
			? localize('margin.step', "Step {0} of {1}", (guide.stepIndex || 0) + 1, guide.stepCount) : localize('margin.name', "Margin");
		this.dots.replaceChildren();
		if (isGuide && guide.stepCount && guide.stepCount > 1 && guide.stepCount <= 8) {
			for (let i = 0; i < guide.stepCount; i++) {
				const dot = append(this.dots, $('span.margin-hint-dot'));
				dot.classList.toggle('done', i < (guide.stepIndex || 0)); dot.classList.toggle('active', i === (guide.stepIndex || 0));
			}
		}
		this.renderLocation();
		this.measure(); this.readSize();
	}

	private renderLocation(): void {
		const guide = this.guide;
		this.location.textContent = localize('margin.line', "Line {0}", this.line);
		this.location.setAttribute('aria-label', localize('margin.goToLine', "Go to Line {0}", this.line));
		this.pill.textContent = guide.mode === 'guide' && guide.stepCount && !guide.success
			? localize('margin.foldedStep', "Step {0} · Line {1}", (guide.stepIndex || 0) + 1, this.line) : localize('margin.folded', "Hint · Line {0}", this.line);
		this.pill.setAttribute('aria-label', localize('margin.unfold', "Show Hint for Line {0}", this.line));
	}

	private measure(): void {
		const info = this.editor.getLayoutInfo();
		const available = Math.max(120, info.width - info.contentLeft - info.verticalScrollbarWidth - 24);
		if (!this.folded && (available < 240 || info.height < 180)) { this.folded = true; this.render(); return; }
		this.root.style.width = `${Math.min(this.folded ? 168 : 360, available)}px`;
		this.content.style.maxHeight = `${Math.max(96, Math.min(440, info.height - 28))}px`;
	}

	private readSize(): void { this.size = { width: this.root.offsetWidth, height: this.root.offsetHeight }; }

	/** Decided per step and per resize, never per keystroke or scroll frame, so the card stays put. */
	private chooseSide(): void {
		const model = this.editor.getModel(); if (!model) { return; }
		const info = this.editor.getLayoutInfo();
		const line = Math.max(1, Math.min(this.line, model.getLineCount()));
		const end = this.editor.getScrolledVisiblePosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
		const cardLeft = info.width - info.verticalScrollbarWidth - 12 - this.size.width;
		this.side = !end || end.left + 44 <= cardLeft ? 'beside' : 'below';
	}

	private caret(): PopupRect | undefined {
		const position = this.editor.getPosition(); const caret = position && this.editor.getScrolledVisiblePosition(position);
		return caret ? { x: caret.left - 8, y: caret.top - 4, width: 24, height: caret.height + 8 } : undefined;
	}

	/** The caret under the card makes it see-through instead of folding it away mid-thought. */
	private updateYield(): void {
		const caret = this.caret();
		this.root.classList.toggle('yield', !this.folded && !!caret && !!this.rect && overlaps(caret, this.rect));
	}

	private layout(animateMove: boolean): void {
		const model = this.editor.getModel();
		if (!model || this.gone) { return; }
		const info = this.editor.getLayoutInfo();
		const lineHeight = this.editor.getOption(EditorOption.lineHeight);
		const line = Math.max(1, Math.min(this.line, model.getLineCount()));
		const start = this.editor.getScrolledVisiblePosition({ lineNumber: line, column: 1 });
		const end = this.editor.getScrolledVisiblePosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
		const visible = !!start && start.top + start.height > 0 && start.top < info.height;

		this.movePointer(visible && start && end ? { x: end.left + 5, y: start.top + lineHeight / 2 - 3 } : undefined, animateMove);
		const { width, height } = this.size;
		if (!width || !height) { return; }
		const bounds = { x: info.contentLeft + 12, y: 10, width: Math.max(120, info.width - info.contentLeft - info.verticalScrollbarWidth - 24), height: Math.max(64, info.height - 20) };
		const right = bounds.x + bounds.width - width;
		const bottom = bounds.y + bounds.height - height;
		let y: number;
		if (visible && start) {
			if (this.folded) { y = start.top + (lineHeight - height) / 2; }
			else if (this.side === 'beside') { y = start.top - 7; }
			else { y = start.top + lineHeight + 10; if (y > bottom) { y = start.top - height - 10; } }
			y = Math.max(bounds.y, Math.min(bottom, y));
		} else { y = start && start.top < 0 ? bounds.y : bottom; }
		const next = { x: Math.max(bounds.x, right), y, width, height };
		const before = this.rect; this.rect = next;
		this.root.style.left = `${next.x}px`; this.root.style.top = `${next.y}px`;
		this.root.classList.toggle('docked', !visible);
		this.location.title = visible ? '' : localize('margin.offscreen', "The hint’s source line is outside the current view. Click to jump to it.");
		if (animateMove && before && (before.x !== next.x || before.y !== next.y || before.width !== next.width || before.height !== next.height)) {
			this.stopAnimations('move');
			this.surface.style.transformOrigin = next.y < before.y ? 'bottom right' : 'top right';
			this.animate(this.root, [{ transform: `translate(${before.x - next.x}px, ${before.y - next.y}px)` }, { transform: 'none' }], 340, settle, 0, 'move');
			this.animate(this.surface, [{ transform: `scale(${before.width / next.width}, ${before.height / next.height})` }, { transform: 'none' }], 340, settle, 0, 'move');
		}
		this.updateYield();
	}

	private movePointer(at: { x: number; y: number } | undefined, animateMove: boolean): void {
		if (!at) { this.pointer.classList.add('hidden'); this.pointerAt = undefined; return; }
		const before = this.pointerAt; this.pointerAt = at;
		this.pointer.classList.remove('hidden');
		this.pointer.style.left = `${at.x}px`; this.pointer.style.top = `${at.y}px`;
		if (!animateMove) { return; }
		this.stopAnimations('pointer');
		if (before && (before.x !== at.x || before.y !== at.y)) {
			this.animate(this.pointer, [{ transform: `translate(${before.x - at.x}px, ${before.y - at.y}px)` }, { transform: 'none' }], 480, 'cubic-bezier(.2,.9,.25,1)', 0, 'pointer');
			this.ping(360);
		} else if (!before) {
			this.animate(this.pointer, [{ opacity: 0, transform: 'translate(-10px, 8px) scale(.7)' }, { opacity: 1, transform: 'none' }], 420, settle, 0, 'pointer');
			this.ping(300);
		}
	}

	/** A single ring settles around the cursor when it lands; nothing loops while idle. */
	private ping(delay: number): void {
		this.animate(this.ring, [{ opacity: .9, transform: 'scale(.35)' }, { opacity: 0, transform: 'scale(1.7)' }], 640, 'cubic-bezier(.2,.7,.3,1)', delay, 'pointer');
	}

	private setFolded(folded: boolean, animate = true): void {
		if (folded === this.folded) { return; }
		const heldFocus = this.root.contains(this.root.ownerDocument.activeElement);
		const update = () => { this.folded = folded; this.render(); };
		if (animate) { this.transition(update); } else { this.stopAnimations(); update(); this.layout(false); }
		if (heldFocus) { (folded ? this.pill : this.fold).focus(); }
	}

	/** The backplate morphs independently; text crossfades at its final readable size. */
	private transition(update: () => void, moved = false): void {
		this.stopAnimations('content'); update(); this.layout(true);
		this.animate(this.folded ? this.pill : this.content, [{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], 200, 'cubic-bezier(.25,1,.5,1)', moved ? 120 : 40, 'content');
		if (this.guide.success) { this.animate(this.mark, [{ transform: 'scale(.5)' }, { transform: 'scale(1.15)', offset: .6 }, { transform: 'scale(1)' }], 420, settle, 80, 'content'); }
	}

	private animate(node: HTMLElement, frames: Keyframe[], duration: number, easing: string, delay = 0, group: AnimationGroup = 'content'): Animation | undefined {
		if (this.accessibility.isMotionReduced() || this.gone) { return; }
		const animation = node.animate(frames, { duration, easing, delay, fill: 'backwards' });
		this.animations.set(animation, group);
		const forget = () => this.animations.delete(animation);
		void animation.finished.then(forget, forget);
		return animation;
	}
	private stopAnimations(group?: AnimationGroup): void {
		for (const [animation, owner] of this.animations) {
			if (!group || owner === group) { animation.cancel(); this.animations.delete(animation); }
		}
	}
	private updateTransparency(): void { this.root.classList.toggle('opaque', this.accessibility.isTransparencyReduced()); }

	private copyCode(): void {
		const code = this.code.textContent || '';
		if (!code) { return; }
		void this.clipboard.writeText(code).then(() => {
			this.copy.classList.replace('codicon-copy', 'codicon-check');
			clearTimeout(this.copiedTimer);
			this.copiedTimer = setTimeout(() => this.copy.classList.replace('codicon-check', 'codicon-copy'), 1400);
		}, () => { /* Clipboard access can be refused; the code stays readable in the card. */ });
	}

	private exit(done: () => void): void {
		if (this.closing) { return; } this.closing = true; this.stopAnimations();
		if (this.root.contains(this.root.ownerDocument.activeElement)) { this.editor.focus(); }
		this.root.inert = true;
		this.animate(this.pointer, [{ opacity: 1 }, { opacity: 0 }], 120, 'ease-out', 0, 'exit');
		const animation = this.animate(this.root, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(3px) scale(.985)' }], 150, 'cubic-bezier(.4,0,1,1)', 0, 'exit');
		const finish = () => { if (!this.gone) { done(); } };
		if (animation) { void animation.finished.then(finish, finish); } else { finish(); }
	}
}
