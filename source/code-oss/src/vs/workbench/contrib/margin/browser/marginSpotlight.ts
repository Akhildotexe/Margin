/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, EventType } from '../../../../base/browser/dom.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IQuickInputService } from '../../../../platform/quickinput/common/quickInput.js';
import { IWorkbenchLayoutService } from '../../../services/layout/browser/layoutService.js';

/** The searches that open Spotlight. Other pickers, such as the theme list, keep their plain form. */
const searches = new Set(['workbench.action.quickOpen', 'workbench.action.quickOpenWithModes', 'workbench.action.showCommands', 'workbench.action.gotoSymbol', 'workbench.action.showAllSymbols', 'workbench.action.gotoLine', 'workbench.action.quickTextSearch']);

/** One search box for files, commands, text, symbols and lines. A row of chips switches what it looks for. */
export class MarginSpotlight extends Disposable {
	private readonly modes = $('div.margin-spotlight-modes');
	private readonly chips: { prefix: string; node: HTMLButtonElement }[] = [];
	private readonly wired = new WeakSet<HTMLElement>();
	private armed = 0;

	constructor(private readonly quick: IQuickInputService, commands: ICommandService, private readonly layout: IWorkbenchLayoutService) {
		super();
		const add = (prefix: string, label: string) => {
			const node = append(this.modes, $<HTMLButtonElement>('button'));
			node.type = 'button'; node.tabIndex = -1; node.textContent = label;
			// Keep the caret in the search box. Losing focus would close it.
			this._register(addDisposableListener(node, EventType.MOUSE_DOWN, event => event.preventDefault()));
			this._register(addDisposableListener(node, EventType.CLICK, () => { this.armed = Date.now(); this.quick.quickAccess.show(prefix); this.mark(prefix); }));
			this.chips.push({ prefix, node });
		};
		add('', localize('margin.spotlight.files', "Files"));
		add('>', localize('margin.spotlight.commands', "Commands"));
		add('%', localize('margin.spotlight.text', "Text"));
		add('@', localize('margin.spotlight.symbols', "Symbols"));
		add(':', localize('margin.spotlight.line', "Line"));
		this._register(commands.onWillExecuteCommand(event => { if (searches.has(event.commandId)) { this.armed = Date.now(); } }));
		this._register(this.quick.onShow(() => this.attach()));
	}

	private attach(): void {
		const widget = this.layout.activeContainer.querySelector<HTMLElement>('.quick-input-widget');
		if (!widget) { return; }
		const searching = Date.now() - this.armed < 1000;
		widget.classList.toggle('margin-spotlight', searching);
		if (!searching) { this.modes.remove(); return; }
		widget.querySelector('.quick-input-header')?.after(this.modes);
		const input = widget.querySelector<HTMLInputElement>('.quick-input-box input');
		this.mark(input?.value ?? '');
		if (input && !this.wired.has(input)) {
			this.wired.add(input);
			this._register(addDisposableListener(input, EventType.INPUT, () => this.mark(input.value)));
		}
	}

	private mark(value: string): void {
		const active = this.chips.find(chip => chip.prefix && value.startsWith(chip.prefix)) ?? this.chips[0];
		for (const chip of this.chips) { chip.node.classList.toggle('active', chip === active); }
	}
}
