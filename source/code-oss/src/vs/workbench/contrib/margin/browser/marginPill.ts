/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, append, addDisposableListener, EventType } from '../../../../base/browser/dom.js';
import { Disposable, toDisposable } from '../../../../base/common/lifecycle.js';
import { ICodeEditor, IOverlayWidget } from '../../../../editor/browser/editorBrowser.js';
import { IAccessibilityService } from '../../../../platform/accessibility/common/accessibility.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';
import { localize } from '../../../../nls.js';

export type MarginState = 'idle' | 'watching' | 'thinking' | 'paused' | 'offline';
export interface MarginStatus { state: MarginState }
export const marginStates: readonly MarginState[] = ['idle', 'watching', 'thinking', 'paused', 'offline'];

/**
 * The always-available way in: a small pill resting at the top of the source, like a
 * companion docked at the edge of the screen. One click or ⌥⌘J asks Margin how to do something.
 */
export class MarginPill extends Disposable {
	private readonly root = $<HTMLButtonElement>('button.margin-pill');
	private readonly glyph = append(this.root, $('span.margin-pill-glyph'));
	private readonly label = append(this.root, $('span.margin-pill-label'));
	private readonly key = append(this.root, $('kbd.margin-key'));
	private status: MarginStatus = { state: 'idle' };
	private hidden = false;

	constructor(
		readonly editor: ICodeEditor,
		commands: ICommandService,
		hover: IHoverService,
		accessibility: IAccessibilityService,
	) {
		super();
		this.root.type = 'button';
		this.key.textContent = '⌥⌘J';
		this.glyph.setAttribute('aria-hidden', 'true');
		this._register(hover.setupDelayedHover(this.root, { content: localize('margin.pillHover', "Tell Margin what you want to do. It points at the line and shows you what to write.") }));
		this._register(addDisposableListener(this.root, EventType.CLICK, () => { void commands.executeCommand('margin.ask'); }));
		const widget: IOverlayWidget = { getId: () => 'margin.companion-pill', getDomNode: () => this.root, getPosition: () => null };
		this.editor.addOverlayWidget(widget);
		this._register(toDisposable(() => this.editor.removeOverlayWidget(widget)));
		this._register(this.editor.onDidLayoutChange(() => this.layout()));
		this.render(); this.layout();
		if (!accessibility.isMotionReduced()) {
			this.root.animate([{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.16,1,.3,1)' });
		}
	}

	setStatus(status: MarginStatus): void { this.status = status; this.render(); this.layout(); }
	setHidden(hidden: boolean): void { this.hidden = hidden; this.layout(); }

	private render(): void {
		const { state } = this.status;
		this.root.className = `margin-pill ${state}`;
		this.glyph.textContent = state === 'idle' || state === 'offline' ? '✦' : '';
		const labels: Record<MarginState, string> = {
			idle: localize('margin.pill.idle', "Ask Margin"),
			watching: localize('margin.pill.watching', "Watching"),
			thinking: localize('margin.pill.thinking', "Thinking…"),
			paused: localize('margin.pill.paused', "Paused"),
			offline: localize('margin.pill.offline', "Sign in to ask"),
		};
		this.label.textContent = labels[state];
		this.key.hidden = state === 'thinking';
		this.root.setAttribute('aria-label', localize('margin.pill.label', "Ask Margin how to do something (Option Command J). Status: {0}", labels[state]));
	}

	private layout(): void {
		const info = this.editor.getLayoutInfo();
		const cramped = info.width - info.contentLeft < 380 || info.height < 120;
		this.root.classList.toggle('hidden', this.hidden || cramped);
		if (this.hidden || cramped) { return; }
		const width = this.root.offsetWidth;
		this.root.style.left = `${Math.max(info.contentLeft + 8, info.width - info.verticalScrollbarWidth - info.minimap.minimapWidth - width - 12)}px`;
		this.root.style.top = '8px';
	}
}
