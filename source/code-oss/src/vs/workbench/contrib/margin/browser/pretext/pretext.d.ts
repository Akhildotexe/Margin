/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/
/** Opaque text measurements from pinned Pretext 0.0.9. */
export interface PreparedText { readonly __preparedText: unique symbol }
export function prepare(text: string, font: string): PreparedText;
export function layout(prepared: PreparedText, width: number, lineHeight: number): { height: number; lineCount: number };
