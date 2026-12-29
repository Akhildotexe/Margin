# Margin — the Code-OSS workbench, with a tutor beside you

Margin 3.5.0 is a fork of **Microsoft Code-OSS 1.137.0**. It builds the
upstream TypeScript/Electron macOS application: Monaco editor, Explorer,
multiple tabs and split editors, command palette, real integrated terminal,
Git, debugger, Problems, settings, keyboard shortcuts, and extension host.
It replaces the earlier SwiftUI interface in this project.

Open `~/Applications/Margin.app` or run `npm start` to launch the latest local build.

## Meet Margo

Margo is the AI tutor in Margin. The name stays the same in Chat, Guide
and saved conversations when you change models. Your provider still handles
the request. Open **Tutor Settings** to see the active model, or click
**Margo** above the message box for provider connections and usage limits.

Click **Choose model** or **Margo** on the start screen, **Model** in the
Tutor sidebar, or **Usage → Margo**. You can also run **Margin: Choose Tutor Model**.
The choice stays with the project and applies to chat, lessons, reviews and
inline completions. Choosing a model for a new project leaves your current
project’s selection alone.

* **Claude Code** uses your installed client. Choose its default model, Sonnet,
  Opus, Haiku or another supported model ID. The client manages browser login
  and runs a separate print session for each request with tools disabled.
  You need a recent Claude Code release supporting `--safe-mode`.
* **Codex** uses ChatGPT sign-in through Pi. New profiles start with GPT-6 Astra.
  Inline suggestions use your chosen model unless you set `margin.suggestModel`.
  **Pi** lists models the bundled runtime reports as available.
* **Local model** discovers models on Ollama, LM Studio or another compatible
  server. Start the server and load a model first.
* **Custom provider** supports Chat Completions, OpenAI Responses, Anthropic
  Messages and Gemini Generate Content. Enter the API base including its
  version. Pick a discovered model or enter its ID manually. Use HTTPS for
  remote servers. The optional key goes in the editor’s secret storage.

Review the destination before switching. Your selected model receives recent
chat and relevant project context, including code and attached text. Turn
off **Live help** to stop automatic requests. Some models may struggle with
the structured replies needed for lessons. If a connection fails, Margin
does not retry the request with a different provider.

## Agents and usage

Select **Usage** in the toolbar, **Margo** above the question box, or
**Settings → Usage**. Switch between **Remaining** and **Used**.
An unavailable reading stays empty. After the reported reset time, a reading
expires. A failed refresh leaves the previous timestamp visible.

* **ChatGPT** reports the Codex subscription linked through Pi. Opening Usage reads the
  reported windows and next resets via the bundled Codex app server. There is
  no model call. The result is cached for a minute. Refresh checks again.
* **Claude Code** checks for a local CLI in `~/.local/bin`,
  `/opt/homebrew/bin` or `/usr/local/bin`. Choose **Connect**, then **Use in Tutor**.
  **Open terminal** starts a separate interactive session in a trusted project. The session-only status line reports
  percentages and reset times after a reply, when supported by the plan.
  Use `/usage` in that session for details. Closing the terminal clears its
  readings. The client keeps its own credentials. When Claude reports a
  usage limit, automatic requests pause. Try another question after the
  reset to resume reviews, or switch tutors.
* **Add provider** lets you add Antigravity, OpenCode, Gemini CLI and
  GitHub Copilot CLI to Usage. Antigravity and GitHub Copilot CLI support browser sign-in.
  Gemini CLI and OpenCode use their interactive setup. To use a model
  in Tutor, choose its supported provider API or Pi connection. Removing a provider from Usage keeps
  the app, its account and any running session intact.

The **All providers** filter changes which entries you see. Each project
keeps its own Tutor chat, lesson, goal and attachments. Opening Usage
doesn't send chat messages. The active source file, diagnostics and
attached context can be sent with a Tutor question.

## Your first project

A new empty window asks what you want to work on. In an existing window
choose **File → New Project…** or click the project name. **Open folder**,
**Recent projects** and **Open editor** let you skip setup. Escape returns
to your previous screen.

A project with no open tabs shows the folder name, **New file**, **Find a
file** and entry points such as a README or main file. The list reads the
top level of up to five workspace folders. It skips hidden files and symlinks.
**Open another folder** switches projects. If the workbench cannot finish
starting, **Reload window** retries and **New window** opens a fresh window.

1. Describe your project or pick a website, game or app to customize.
   Suggestions rotate each time you open New Project. **More ideas** changes
   the suggestions without replacing your draft. The 15 suggested projects
   run locally in a browser and need no account.
2. **Tutor** starts with a small exercise and a first step. **Build** starts
   with a runnable example. Press Return to continue, or Shift-Return for a
   new line.
3. Check the suggested language, first file and folder name. Use **Change…**
   to pick a parent folder. **Create project** makes a new folder inside
   `~/Margin Projects` by default. Margin leaves existing folders alone.
4. Read the first step beside your code. If you see **Review folder**,
   check the contents and trust the folder only if you know the source.
   Run the file with **⌘R** or the button in Tutor.

Setup uses local examples, including Python games, tic-tac-toe in Python,
JavaScript or TypeScript, and a simple web page. Other ideas get a starting
example in the chosen language. Creating the project does not run the code
or send a model request. The goal stays with the workspace. In a trusted
folder, signed-in live reviews can use it once you edit. Turn off **Live help**
to pause automatic feedback.

## Customize Margin

Open the top-right settings button or press **⌘,**. Choose a theme, adjust
the editor and terminal, or change file and tutor preferences. Search includes built-in and extension settings. The five quick sections
save changes to your user profile immediately.

**All settings** browses the full catalog inside Margin. Choose **User** or
**Workspace**, filter by category, or pick **Modified** to review your changes.
Switches and menus save immediately. Confirm typed values with the checkmark.
Use the reset arrow to remove an override. **Advanced editor** opens the
original editor with the current search. Use **Tutor → Account
and model settings** for account and model choices.

Run `npm run test:settings` after building to exercise the settings window
in a temporary profile.

## Project MCP servers

Choose **MCP** in the top bar or **Settings → MCP servers**. A project with
servers opens to **In project**. In a multi-folder workspace, use the folder
menu to switch projects. The list includes the selected folder’s
`.vscode/mcp.json`, its root `.mcp.json`, and the shared MCP section of the
open `.code-workspace` file. Cursor project servers can also use the built-in
runtime when Cursor workspace discovery is enabled.

In a trusted local project, the Marketplace checks Codex, Cursor, Gemini,
Claude Code and VS Code settings. It groups matching personal servers from
these tools and Claude Desktop under **Available on this Mac**. If a project
mentions one of those servers alongside MCP in `CLAUDE.md` or `AGENTS.md`,
it appears as a suggestion. Text alone cannot supply a launch command.
Up to 80 immediate subfolders are checked separately. Open a child project
to manage its servers in that folder.

Select **Review** to check an import, then **Add to project** to save it.
The original configuration stays in place. Servers with private arguments,
headers or other custom settings require manual setup. Use **Scan again**
after changing another app’s settings. Discovery runs locally without
starting any servers.

- **Featured** has eight built-in choices. **GitHub registry** sends the
  search term to GitHub for community listings. Review the publisher, host,
  package and permissions before connecting.
- Use **+ Add server** to enter a URL or a local executable. Give each
  argument its own line. The new entry goes in the selected folder’s
  `.vscode/mcp.json`. This file may be checked into Git. Keep credentials
  out of URLs and arguments. If a server needs a bearer token or API key,
  choose the matching prompt so the file contains only an input reference.
- Select **Start** when ready. A local server runs with your account's
  permissions. Network services may ask you to sign in. Pick a server for
  details, tools, reconnect, output, disable, or uninstall. Uninstall stops
  it and removes its configuration entry. It leaves saved inputs, other
  servers and downloaded packages alone. Use **Open file** for advanced options.
  If a connection fails, open the server’s details for **Reconnect** or
  **Output**. Reconnecting keeps your project configuration.
- For a connected server, select a tool, fill in its fields or use JSON, and review
  the call. **Run once** can affect local or remote data. Sharing the
  result with Tutor requires another confirmation. Attached text persists
  with the workspace and accompanies tutor requests until you remove it.
  Margin never grants Tutor automatic tool access.

## Moving around

Click **Files**, **Find**, **Git**, **Run** or **Extensions** to switch panes.
**MCP** beside Extensions opens the project’s server list and marketplace.
Press, slide and release to pick a destination. Escape cancels. With keyboard
focus on a tab, use the arrow keys, Home or End, then Enter.

Choose **Settings → Edit layout** or right-click the toolbar. Drag controls
between the top and bottom bars, or select one and use the arrow keys.
**Done** saves the layout for this profile. **Cancel** discards the edits.
Choose **Reset layout** and **Done** to restore the defaults.

Click the activity meters to check CPU, memory and GPU use across your
computer. The bars show up to 20 recent samples. Yellow starts at 50% and
red at 85%. **Open Process Explorer** groups Margin’s resource use by
activity. Choose **All processes** for individual processes and IDs.
Hide the meters in **Settings → Appearance**.

The bell shows run failures, code errors and account issues with a next
step for each. Marking items read clears the badge. Fixing the issue clears
the item. You can also reach the workbench’s full notification list here.

## Feedback as you type

Open a source file and start typing. No goal or sign-in is needed for local
feedback. A small glowing blue buddy trails your mouse on a spring within the
active editor. Start typing and it moves beside the line you are writing.
When you pause it dims and stays with you.

Try typing `if total >= 40` in Python. The buddy flies to the line in an arc,
and a blue bubble pops out of it with the missing colon highlighted. Problems
turn the buddy and bubble amber. A fix turns them green. Choose **Why?** to learn how a block works,
then press Escape to keep coding. Type the colon and the note acknowledges
that change. A loop like `for price in prices:` gets a short explanation using
your variable names. Try `for index in range(2, 10, 3):` to preview 2, 5 and 8.
Margin reads the integer arguments locally without executing the program.

Look for a ring inside `print()` or `console.log()`. Try `if total = 45:`
to see the exact operator circled. Press Enter after `total -= 10` for a
one-time explanation. These marks follow the code as you scroll. Captions
move or hide when there is no clear space nearby. Turn off **Code marks**
under **Settings → Tutor** to keep just the tip.

Small local tips appear after about 220 ms, or immediately when you finish a
line with Enter. Built-in tips cover common Python, JavaScript and TypeScript
constructs. Other errors and warnings come from the active language service
when it reports them. Only the problem near the edit appears in the note.
Close the note for a minute of quiet. Click **Live help** to suspend all
automatic help, including model completions.

In **Tutor Settings**, turn off **Follow my cursor in the editor** to show
the pointer only for teaching. You can switch off local hints independently
and adjust the delay before a model review. An expired Pi login leaves local hints
available. Choose **Sign in with ChatGPT** to resume Codex reviews.

## Guided learning

Choose **Chat** for a question, even if you haven't opened a file. The tutor
uses the code visible to it when you send the question. You can continue
editing or switch tabs while it replies. For large files, Chat sends an
excerpt around the cursor and tells you which line it used. Move the cursor
to ask about a different part.

Choose **Guide** for steps attached to specific lines in an open source file.
If the file is too large for a walkthrough, your draft stays in the box so
you can switch to Chat.

1. Open your project and a source file.
2. Press **Option-Command-J**, click the **Ask Margo** pill at the bottom of the
   editor, or choose **Guide** in the Tutor sidebar and type a request.
   Say what you want, for example "add 'nice' to the end of the input".
3. A small cursor glides to the line, the line gets a rounded outline, and a
   card beside it shows one step: what to do, the exact code to type, and
   **Why?** on request. **Copy** puts the code on the clipboard; you type or
   paste it yourself.
4. Keep coding. The card highlights the part of the example you've typed.
   **Matches example** means the text matches. **Checking…** means a review
   is in progress. A successful review advances the lesson. Equivalent
   solutions are welcome.
5. **Another hint**, **Skip step**, minimize (chevron or Escape), **Line N** to
   jump back, and **Pause** are always in the card. Chat is optional.

You can also ask “Where do I sign in?” or “How do I turn on auto save?”
Margin points to the controls one at a time. **Usage** opens your tutor
connections and limits. **Files** toggles the Explorer. To look up a command,
click **Search anything** and type `>` followed by the command name.
A small glowing pointer and rounded card leave
the editor undimmed and the controls clickable. Collapse or Escape folds the
card; Resume Guide restores it, and Close ends it. Clicking a target or pressing
Enter in a guided input acknowledges that step; it does not verify a setting's
final value. Menu commands use the Command Palette because native macOS menus
and file pickers are outside the guide's workbench surface.

While you type, suggestions appear as ghost text at the cursor. The current
step can continue across lines and inside auto-closed delimiters. Elsewhere,
Your tutor can suggest a short continuation toward your goal. Tab accepts a
suggestion. Keep typing to ignore it. **Margin: Inline Suggestions** turns
these completions off.

Without a question, setting a goal once is enough: after a typing pause, a
hint appears beside the relevant line, again with the code it recommends.
The tutor reads the active source, selection, actual language diagnostics,
goal, attached text, recent conversation and available run evidence. Automatic
reviews start after 1.2 seconds by default, with a longer pause of at least 2.5
seconds for a partial example. Consecutive automatic reviews are spaced at
least eight seconds apart, or three seconds for guided checks. A new edit
cancels an outdated request. Automatic guidance leaves keyboard focus and
scroll position alone, pauses when the app loses focus, and skips unchanged
context. It never clicks controls.

The companion floats above the editor without inserting space between code
lines. It makes room for the current example and yields when your caret moves
behind the card. Scrolling keeps hints attached to the relevant line. Reduce
Motion disables following and spatial transitions. The pointer uses editor
events locally and never captures the screen. Hold Control-Option to peek at
editor inlay hints.

Switch to **Chat** for a written answer in the sidebar. Your draft stays
in place when you change modes. Use the paperclip to attach a reference.
Choose **Set a goal** to save an assignment. During a lesson, these actions
are under **Tools**, and the paperclip stays beside your message.

For a local editor tour, choose **More tools → Take a tour** or open the Command Palette (Shift-Command-P) and run
**Margin: Show Me Around the Workbench**. The guide points to the actual
Explorer, Problems, Terminal, and Extensions controls; clicking each target
advances the tour. This tour does not need a model request. No screen recording
or Accessibility permission is needed for tutoring.

**Tutor → More tools → Open Lab 8-2** creates a learning folder with your original story and
the starter from your example. It does not hard-code the homework answer.
Python diagnostics are supplied by bundled BasedPyright. TypeScript and
JavaScript language services, debugging, and Git come from Code-OSS.

| Shortcut | Action |
| --- | --- |
| Option-Command-J | Ask Margo how to do something |
| Option-Command-H | Review the current code |
| Option-Command-G | Start a guided lesson |
| Option-Command-E | Explain the selection |
| Command-R, in the editor | Run the current source file |

Runs use the real integrated task terminal. Node.js is bundled for JavaScript
and erasable-syntax TypeScript. Swift, Python, C/C++, Go, Rust, Ruby, and Java
use the corresponding installed compiler/runtime. HTML opens in your browser. Unsupported file types
open the normal VS Code task picker. Existing project tasks, debug adapters,
and language extensions remain available. AI advice cannot execute commands
or edit files. Read aloud uses a small Swift/AVFoundation helper.

Extensions are available through **Open VSX** and **Install from VSIX**.
Microsoft's proprietary Marketplace and Pylance licensing are not inherited
by a Code-OSS fork. Compatible open-source alternatives can be installed.

## Build

Apple Silicon macOS 14 or later, Xcode command-line tools, and network access are needed
for the first build. The script downloads the upstream-pinned Node.js 24.18.0
into `.toolchain`; it does not replace your global Node installation.

```sh
npm run build          # Type-check, test, build Code-OSS, assemble and sign the app
npm start              # Open the resulting macOS app
npm run package:mac    # Build and verify the DMG
MARGIN_BUILD_NAME=Agents npm run build  # A separate signed preview
npm run package:mac -- Agents # Package the latest preview with an Agents label
npm run test:folders   # Picker, edits, Unicode paths, restore and slow or failed startup
npm run test:beta      # Chat identity, commands, attachments, long files, layout, Git, Python, recovery and JS debugging
npm run test:native-folder # Native dialog flow with simulated macOS choices
npm run test:agents    # Provider management, terminal fixtures and plan limits
npm run test:usage     # Bundled Pi + Codex, local usage limits, revoked login and outages
npm run test:providers # Check that the signed bridge rejects retired API requests
npm test               # Guidance, scheduling, suggestions and guide placement tests
npm run test:ideas     # Open and interact with all 15 starters in headless Chrome
npm run test:home      # First launch, projects, trust, layout, run failures and alerts
npm run test:signin    # Bundled Pi login, fallback and retry without opening a browser
npm run test:reconnect # Recover from an unresponsive tutor and stalled sign-in
npm run test:settings  # Settings and search in a disposable desktop profile
npm run test:studio    # Project connections, toolbar interactions and live marks in disposable profiles
npm run test:history   # Verify a full minute of activity history and rollover
npm run test:registry  # Optional live GitHub registry search and pagination
npm run test:typing    # Signed-out keyboard test in the packaged app
npm run test:companion # Wrapped lines, split editors, scrolling and live tour targets
npm run test:guided    # Keyboard test using a disposable, deterministic tutor bridge
npm run test:live      # Two real Pi/Codex requests using your existing login
npm run test:workbench # Verify the packaged lab and Python diagnostics in Code-OSS
```

After changing only tutor extension code or its webview, `npm run build:tutor`
rebuilds and assembles it against the existing upstream workbench output.
Core workbench edits require `npm run build`.

## Source map

- `code-oss/`: full upstream source, local `margin-workbench` branch, `upstream` remote.
- `code-oss/extensions/margin-tutor/`: tutor controller, OAuth harness client,
  grounded lesson protocol, and themed sidebar.
- `code-oss/extensions/margin-tutor/src/typing.ts`, `typingFeedback.ts`, and
  `suggest.ts`: local hints, diagnostic selection and example matching.
- `code-oss/src/vs/workbench/contrib/margin/`: the floating companion card,
  its pointing cursor, the Ask Margo pill, and actual-control guide
  integration.
- `margin/ui/preview/`: a stand-in editor that runs the real pointer and
  bubble code in a browser. `node margin/ui/preview/build.mjs` writes
  `companion-preview.html`, for trying motion without a Code-OSS build.
- `code-oss/src/vs/workbench/browser/parts/compositeBarActions.ts`: stable
  target markers owned by activity/panel controls.
- `margin/harness/`: isolated Pi SDK bridge with no tools or workspace plugins.
- `margin/macOS/`: native Swift speech helper.
- `margin/ui/`: pinned Pretext dependency used for text measurement; the vendored
  workbench bundle can be refreshed with `node scripts/update-pretext.mjs` after
  `npm ci --prefix margin/ui --ignore-scripts`.
- `margin/samples/`, `margin/tests/`: learning files and focused validation.
- `scripts/*-workbench.sh`: reproducible build, assembly, launch, and DMG scripts.

Code-OSS is pinned to `645f29cc3176500b4b5762ba887cf2a7f0ffdf2c`
(tag `1.137.0`). Pi and BasedPyright are pinned too. Upstream licenses and
third-party notices remain inside the app. Branding uses Margin's own icon,
bundle ID, URL protocol, and separate user-data directory.

## Current distribution status

Margin 3.5.0 for Apple Silicon Macs uses an ad hoc signature. It has not
been notarized by Apple, so macOS may block the download. Check the SHA-256
checksum against the GitHub release before installing. Updates are manual.
The tutor interface is in English.

Goals, conversation, lesson progress, and explicitly attached text are saved locally per workspace. Pi keeps OAuth credentials in its own authentication store; credentials are not copied into the application bundle.

Code-step completion is a model assessment, not a formal correctness proof.
Run evidence includes an exit code and output when shell integration supplies
it. The UI does not claim that a clean exit proves an assignment correct.

The old `native/`, `src/`, `electron/`, and `server.mjs` implementations are
preserved as history. They are not the default app or build target.
