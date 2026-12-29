# Margin

Margin is a code editor with a tutor beside your code. Describe what you want to make, choose **Tutor** to learn one step at a time or **Build** to start with a runnable example, then edit and run it yourself.

**[Download Margin 3.5.0 for Mac](https://github.com/Akhildotexe/Margin/releases/download/v3.5.0/Margin-3.5.0-arm64.dmg)** · [Release notes](https://github.com/Akhildotexe/Margin/releases/tag/v3.5.0) · [All releases](https://github.com/Akhildotexe/Margin/releases)

![Margin showing a sample Python exercise and a Margo hint about the if statement](docs/margo.png)

## Install on Mac

Margin runs on **Apple Silicon Macs with macOS 14 or later**. The disk image is signed ad hoc and has no Apple notarization. macOS may block it. See [Apple’s guide to opening downloaded apps](https://support.apple.com/en-us/102445) if you see a warning.

1. Download the [disk image](https://github.com/Akhildotexe/Margin/releases/download/v3.5.0/Margin-3.5.0-arm64.dmg) and [checksum file](https://github.com/Akhildotexe/Margin/releases/download/v3.5.0/Margin-3.5.0-arm64.dmg.sha256) into the same folder.
2. Open Terminal in that folder and run the command below. Continue only if it reports `OK`.
3. Save your work and quit any open copy of Margin. Open the disk image, drag **Margin** to **Applications**, then eject the disk image.
4. Open **Margin** from Applications. Try **More ideas** for another set of projects, or choose **Open folder** to use your own.

~~~sh
shasum -a 256 -c Margin-3.5.0-arm64.dmg.sha256
~~~

## New in 3.5.0

- **Meet Margo.** Chats, guided lessons and hints use the same tutor name when you switch models. Recent replies and cleared chats survive a reload.
- **Pick a model for each project.** Use Codex, Claude Code, Pi, a local model or a compatible hosted provider. Open **Model** in Tutor to switch. Check account limits in **Usage** when supported.
- **Start with a working example.** Choose from 15 interactive starters, with new suggestions each time you open a project window.
- **See more of your code.** Full-screen navigation stays visible. Rounded panes, color file icons, slimmer scrollbars and a code minimap make it easier to move around longer files.
- **Find existing MCP servers.** Review servers configured in a trusted project, its subfolders or other supported tools before connecting.

The starter projects and local typing hints work without an account. For AI replies, connect your own provider or local model. The selected model may receive your question, recent chat, code, diagnostics and attachments. Pause **Live help** to stop automatic reviews.

[Getting started](source/margin/INSTALL.txt) · [Editor and tutor guide](source/README.md)

## Version history

| Build | Date | Download | Source |
| --- | --- | --- | --- |
| [3.5.0 · Margo](https://github.com/Akhildotexe/Margin/releases/tag/v3.5.0) | 2026-12-29 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.5.0/Margin-3.5.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.5.0/Margin-3.5.0-arm64.dmg.sha256) | [Restore](https://github.com/Akhildotexe/Margin/tree/v3.5.0#restore-the-source) |
| [3.4.0 · Agents](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-agents) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-agents/Margin-3.4.0-Agents-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-agents/Margin-3.4.0-Agents-arm64.dmg.sha256) | [Restore](https://github.com/Akhildotexe/Margin/tree/v3.4.0-agents#restore-the-source) |
| [3.4.0 · Home](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-home) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-home/Margin-3.4.0-Home-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-home/Margin-3.4.0-Home-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0-home/source) |
| [3.4.0 · Sidebars](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-sidebars) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-sidebars/Margin-3.4.0-Sidebars-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-sidebars/Margin-3.4.0-Sidebars-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0-sidebars/source) |
| [3.4.0 · Projects](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-projects) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-projects/Margin-3.4.0-Projects-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-projects/Margin-3.4.0-Projects-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0-projects/source) |
| [3.4.0 · Settings](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-settings) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-settings/Margin-3.4.0-Settings-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-settings/Margin-3.4.0-Settings-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0-settings/source) |
| [3.4.0 · Quick Settings](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-quick-settings) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-quick-settings/Margin-3.4.0-Quick-Settings-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-quick-settings/Margin-3.4.0-Quick-Settings-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0-quick-settings/source) |
| [3.4.0 · Workspace](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0-workspace) | 2026-12-28 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-workspace/Margin-3.4.0-Workspace-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0-workspace/Margin-3.4.0-Workspace-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0-workspace/source) |
| [3.4.0 · Live typing feedback](https://github.com/Akhildotexe/Margin/releases/tag/v3.4.0) | 2026-12-14 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0/Margin-3.4.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.4.0/Margin-3.4.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.4.0/source) |
| [3.3.1 · Code suggestions](https://github.com/Akhildotexe/Margin/releases/tag/v3.3.1) | 2026-09-13 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.3.1/Margin-3.3.1-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.3.1/Margin-3.3.1-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.3.1/source) |
| [3.3.0 · Ask Margin](https://github.com/Akhildotexe/Margin/releases/tag/v3.3.0) | 2026-09-13 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.3.0/Margin-3.3.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.3.0/Margin-3.3.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.3.0/source) |
| [3.2.0 · Inline companion](https://github.com/Akhildotexe/Margin/releases/tag/v3.2.0) | 2026-09-11 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.2.0/Margin-3.2.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.2.0/Margin-3.2.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.2.0/source) |
| [3.1.0 · Live guidance](https://github.com/Akhildotexe/Margin/releases/tag/v3.1.0) | 2026-09-11 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.1.0/Margin-3.1.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.1.0/Margin-3.1.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.1.0/source) |
| [3.0.0 · Code-OSS workbench](https://github.com/Akhildotexe/Margin/releases/tag/v3.0.0) | 2026-09-10 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v3.0.0/Margin-3.0.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v3.0.0/Margin-3.0.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v3.0.0/source) |
| [2.0.0 · Native Swift editor](https://github.com/Akhildotexe/Margin/releases/tag/v2.0.0) | 2026-09-10 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v2.0.0/Margin-2.0.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v2.0.0/Margin-2.0.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v2.0.0/source) |
| [1.0.0 · Electron prototype](https://github.com/Akhildotexe/Margin/releases/tag/v1.0.0) | 2026-09-10 | [DMG](https://github.com/Akhildotexe/Margin/releases/download/v1.0.0/Margin-1.0.0-arm64.dmg) · [SHA-256](https://github.com/Akhildotexe/Margin/releases/download/v1.0.0/Margin-1.0.0-arm64.dmg.sha256) | [Partial](https://github.com/Akhildotexe/Margin/tree/v1.0.0/source) |

The [checksum list](SHA256SUMS) covers all 16 releases. Versions through 3.4.0 are archived builds, including several snapshots with the same version number. Each has its own tag. Older builds may share settings with a newer installation.

## Restore the source

The repository contains Margin’s changes and a script that fetches [Code-OSS 1.137.0](https://github.com/microsoft/vscode/tree/645f29cc3176500b4b5762ba887cf2a7f0ffdf2c), checks its exact commit and applies the files under [source](source). The script requires Git, rsync and a new destination folder.

From a fresh checkout, use Node.js 24.18.0 and run

~~~sh
./restore-source.sh ../Margin-source
cd ../Margin-source
npm ci --prefix code-oss/extensions/margin-tutor --include=dev --ignore-scripts
npm test
~~~

To build the Mac app, install the Xcode command line tools with Swift 6, Python 3, ripgrep and the [Code-OSS build prerequisites](https://github.com/microsoft/vscode/wiki/How-to-Contribute). Allow several gigabytes of free disk space. The build downloads dependencies and signs locally by default.

~~~sh
npm ci
npm run build
npm start
~~~

See the [build and test guide](source/README.md#build) for additional checks. The public disk image also goes through a separate packaging pass to remove build metadata and extension telemetry identifiers. Some historical tags contain only partial source snapshots.

## Credits

Margin is an independent application built on Microsoft Code-OSS. See the [upstream MIT license](source/code-oss/LICENSE.txt), [third-party notices](source/margin/THIRD_PARTY_NOTICES.md) and [file icon licenses](source/code-oss/extensions/theme-defaults/fileicons/margin/logos).
