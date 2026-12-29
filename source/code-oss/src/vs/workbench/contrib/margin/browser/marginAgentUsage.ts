/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface UsageWindow {
	label: string;
	usedPercent: number;
	resetsAt?: number;
	remaining?: number;
	limit?: number;
}

export interface AgentLimits {
	plan?: string;
	credits?: string;
	blocked?: boolean;
	updatedAt: number;
	windows: UsageWindow[];
}

/** Minutes are rounded up so a future reset can never read as zero minutes. */
export function resetTime(at: number | undefined, now: number): string {
	if (!at || !Number.isFinite(at)) { return ''; }
	const minutes = Math.ceil((at - now) / 60000);
	if (minutes <= 0) { return 'elapsed'; }
	if (minutes < 60) { return minutes + 'm'; }
	const hours = Math.floor(minutes / 60);
	if (hours < 24) { return hours + 'h' + (minutes % 60 ? ' ' + minutes % 60 + 'm' : ''); }
	return Math.floor(hours / 24) + 'd' + (hours % 24 ? ' ' + hours % 24 + 'h' : '');
}

export function usageValue(window: UsageWindow, used: boolean, now: number) {
	if (!Number.isFinite(window.usedPercent) || window.usedPercent < 0 || (window.resetsAt && window.resetsAt <= now)) { return undefined; }
	const consumed = Math.min(100, window.usedPercent);
	const pct = used ? consumed : 100 - consumed;
	const prefix = pct > 0 && pct < 1 ? '<1' : pct > 99 && pct < 100 ? '>99' : String(Math.round(pct));
	const amount = window.limit && typeof window.remaining === 'number' ? used ? window.limit - window.remaining : window.remaining : undefined;
	return { pct, text: prefix + '%', amount, low: consumed >= 90 };
}
