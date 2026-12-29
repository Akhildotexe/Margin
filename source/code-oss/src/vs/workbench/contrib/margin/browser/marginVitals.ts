/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, append, EventType } from '../../../../base/browser/dom.js';
import { Disposable } from '../../../../base/common/lifecycle.js';
import { localize } from '../../../../nls.js';
import { ICommandService } from '../../../../platform/commands/common/commands.js';
import { IHoverService } from '../../../../platform/hover/browser/hover.js';

/** One sample of the machine. Shares run from 0 to 1; memory is in bytes. */
export interface MarginVitalsReading { cpu?: number; gpu?: number; memoryUsed?: number; memoryTotal?: number }

type Kind = 'cpu' | 'memory' | 'gpu';

/** Three small meters in the top bar: processor, memory and graphics. Green, then yellow from half, then red when nearly full. */
export class MarginVitals extends Disposable {
	readonly root = $<HTMLButtonElement>('button.margin-bar-button.margin-bar-vitals');
	private readonly meters = new Map<Kind, { node: HTMLElement; fill: HTMLElement }>();
	private summary = '';

	constructor(commands: ICommandService, hover: IHoverService) {
		super();
		this.root.type = 'button';
		for (const kind of ['cpu', 'memory', 'gpu'] as const) {
			const node = append(this.root, $('span.margin-vital.off'));
			append(node, $(`span.margin-icon.margin-icon-${kind}`));
			const fill = append(append(node, $('span.margin-vital-track')), $('span.margin-vital-fill'));
			this.meters.set(kind, { node, fill });
		}
		this._register(hover.setupDelayedHover(this.root, () => ({ content: this.summary })));
		this._register(addDisposableListener(this.root, EventType.CLICK, () => { commands.executeCommand('workbench.action.openProcessExplorer').then(undefined, () => undefined); }));
	}

	set(reading: MarginVitalsReading): void {
		if (!reading || typeof reading !== 'object') { return; }
		const share = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : undefined;
		const percent = (value: number) => Math.round(value * 100);
		const gigabytes = (bytes: number) => bytes / 2 ** 30;
		const total = typeof reading.memoryTotal === 'number' && reading.memoryTotal > 0 ? reading.memoryTotal : undefined;
		const cpu = share(reading.cpu), gpu = share(reading.gpu);
		const memory = total && typeof reading.memoryUsed === 'number' ? share(reading.memoryUsed / total) : undefined;
		const parts: string[] = [];
		if (cpu !== undefined) { parts.push(localize('margin.vitals.cpu', "CPU {0}%", percent(cpu))); }
		if (memory !== undefined && total) { parts.push(localize('margin.vitals.memory', "Memory {0} of {1} GB", gigabytes(memory * total).toFixed(1), Math.round(gigabytes(total)))); }
		if (gpu !== undefined) { parts.push(localize('margin.vitals.gpu', "GPU {0}%", percent(gpu))); }
		this.summary = parts.join('  ·  ');
		this.root.setAttribute('aria-label', this.summary);
		this.root.classList.toggle('shown', parts.length > 0);
		for (const [kind, value] of [['cpu', cpu], ['memory', memory], ['gpu', gpu]] as const) {
			const meter = this.meters.get(kind)!;
			meter.node.classList.toggle('off', value === undefined);
			if (value === undefined) { continue; }
			meter.fill.style.width = `${Math.max(8, percent(value))}%`;
			meter.fill.dataset.level = value >= .85 ? 'high' : value >= .5 ? 'busy' : 'calm';
		}
	}
}
