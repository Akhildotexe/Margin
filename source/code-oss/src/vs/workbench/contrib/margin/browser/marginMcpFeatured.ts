/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/


import { localize } from '../../../../nls.js';
import { MarginListing } from './marginMcpCatalog.js';

function featured(name: string, title: string, description: string, url: string, docs: string): MarginListing {
	return { id: name, name, brand: name, title, description, launch: { type: 'http', url }, docs };
}

/** Offline picks. Opening this page contacts no external service. */
export const marginFeatured = [
	featured('github', 'GitHub', localize('servers.github', "Repositories, issues and pull requests."), 'https://api.githubcopilot.com/mcp/', 'https://github.com/github/github-mcp-server'),
	featured('figma', 'Figma', localize('servers.figma', "Layouts, components and design tokens."), 'https://mcp.figma.com/mcp', 'https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/'),
	featured('linear', 'Linear', localize('servers.linear', "Plan work with issues and projects."), 'https://mcp.linear.app/mcp', 'https://linear.app/docs/mcp'),
	featured('notion', 'Notion', localize('servers.notion', "Find pages and browse team notes."), 'https://mcp.notion.com/mcp', 'https://developers.notion.com/guides/mcp/get-started-with-mcp'),
	featured('vercel', 'Vercel', localize('servers.vercel', "Inspect builds and deployments."), 'https://mcp.vercel.com', 'https://vercel.com/docs/agent-resources/vercel-mcp'),
	featured('supabase', 'Supabase', localize('servers.supabase', "Explore database schemas in read-only mode."), 'https://mcp.supabase.com/mcp?read_only=true', 'https://supabase.com/docs/guides/getting-started/mcp'),
	featured('openai-docs', 'OpenAI Docs', localize('servers.docs', "Search developer guides and API references."), 'https://developers.openai.com/mcp', 'https://developers.openai.com/learn/docs-mcp'),
	featured('cloudflare', 'Cloudflare', localize('servers.cloudflare', "Work with Workers, DNS and storage."), 'https://mcp.cloudflare.com/mcp', 'https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/'),
];
