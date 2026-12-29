/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const toolbarItems = ['navigation', 'search', 'activity', 'branch', 'terminal', 'tutor', 'agents', 'notifications'] as const;
export type ToolbarItem = typeof toolbarItems[number];
export type ToolbarEdge = 'top' | 'bottom';
export interface ToolbarState { top: ToolbarItem[]; bottom: ToolbarItem[] }

/** Recover gracefully after new controls are added or the user switches versions. */
export function toolbarState(value?: unknown): ToolbarState {
	const left = new Set<ToolbarItem>(toolbarItems);
	const state: ToolbarState = { top: [], bottom: [] };
	if (value && typeof value === 'object') {
		for (const edge of ['top', 'bottom'] as const) {
			const list = (value as Record<string, unknown>)[edge];
			if (!Array.isArray(list)) { continue; }
			for (const item of list) { if (left.delete(item)) { state[edge].push(item); } }
		}
	}
	state.top.push(...left);
	return state;
}

export function placeTool(state: ToolbarState, item: ToolbarItem, edge: ToolbarEdge, slot: number): ToolbarState {
	const result = { top: state.top.filter(id => id !== item), bottom: state.bottom.filter(id => id !== item) };
	result[edge].splice(Math.max(0, slot), 0, item);
	return result;
}
