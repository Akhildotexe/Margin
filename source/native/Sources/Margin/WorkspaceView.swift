import SwiftUI
import AppKit

struct WorkspaceView: View {
    @Bindable var workspace: Workspace
    @State private var columns: NavigationSplitViewVisibility = .all
    var body: some View {
        GeometryReader { geometry in
        NavigationSplitView(columnVisibility: $columns) {
            ProjectSidebar(workspace: workspace)
                .frame(height: geometry.size.height)
                .navigationSplitViewColumnWidth(min: 190, ideal: 230, max: 340)
        } detail: {
            HSplitView {
                editorColumn.frame(minWidth: 420).frame(height: geometry.size.height)
                if workspace.showTutor { TutorPanel(workspace: workspace).frame(minWidth: 300, idealWidth: 360, maxWidth: 500).frame(height: geometry.size.height) }
            }
        }
        .navigationSplitViewStyle(.balanced)
        }
        .navigationTitle(workspace.title)
        .navigationSubtitle(workspace.active.map { workspace.relative($0.url) } ?? "Your learning workspace")
        .toolbar {
            ToolbarItemGroup(placement: .navigation) {
                Button { workspace.openFolder() } label: { Image(systemName: "folder.badge.plus") }.help("Open Project · ⌘O").accessibilityLabel("Open Project")
            }
            ToolbarItemGroup(placement: .primaryAction) {
                Button { workspace.sheet = .assignment } label: { Label("Assignment", systemImage: "book.closed") }.help("Set your learning goal")
                Button { workspace.sheet = .settings } label: {
                    HStack(spacing: 5) { Circle().fill(workspace.pi.subscription && workspace.pi.ready ? Color.green : Color.orange).frame(width: 5, height: 5); Text("Codex via Pi").font(.system(size: 11)) }
                }.help(workspace.pi.connectionText).accessibilityLabel("Codex connection")
                Button { workspace.run() } label: { Label(workspace.runner.running ? "Stop" : "Run", systemImage: workspace.runner.running ? "stop.fill" : "play.fill") }
                    .tint(.accentColor).keyboardShortcut("r").help("Run current file · ⌘R").disabled(workspace.active == nil && workspace.customCommand.isEmpty && !workspace.runner.running).accessibilityIdentifier("runCode")
                Button { workspace.showTutor.toggle() } label: { Image(systemName: "sidebar.right") }.help("Toggle tutor").accessibilityLabel("Toggle tutor")
            }
        }
        .sheet(item: $workspace.sheet) { sheet in
            switch sheet {
            case .settings: SettingsPanel(workspace: workspace)
            case .assignment: AssignmentPanel(workspace: workspace)
            case .newFile: NewFilePanel(workspace: workspace)
            case .commands: CommandPanel(workspace: workspace)
            }
        }
        .alert("Margin", isPresented: Binding(get: { workspace.error != nil }, set: { if !$0 { workspace.error = nil } })) { Button("OK") { workspace.error = nil } } message: { Text(workspace.error ?? "") }
        .onChange(of: workspace.activeID) { _, _ in workspace.cancelObservation(); workspace.observation = ""; workspace.gotoLine = nil; workspace.persistSoon() }
    }
    private var editorColumn: some View {
        VStack(spacing: 0) {
            documentTabs
            if let document = workspace.active {
                HStack(spacing: 6) {
                    Image(systemName: "folder").foregroundStyle(.secondary)
                    Text(workspace.title).foregroundStyle(.secondary)
                    Image(systemName: "chevron.right").font(.system(size: 8))
                    Text(workspace.relative(document.url)).lineLimit(1).truncationMode(.middle)
                    Spacer()
                    Text(document.language.rawValue).foregroundStyle(document.language.tint)
                }.font(.system(size: 10)).padding(.horizontal, 16).frame(height: 31).background(.bar)
                VSplitView {
                    VStack(spacing: 0) {
                        NativeCodeEditor(document: document, fontSize: workspace.fontSize, gotoLine: workspace.gotoLine) { workspace.edited() }.frame(minHeight: 170)
                        if !workspace.observation.isEmpty && workspace.observationFile == document.name {
                            inlineObservation
                        }
                    }.frame(minHeight: 220)
                    if workspace.showOutput { OutputPanel(workspace: workspace).frame(minHeight: 130, idealHeight: 205, maxHeight: 420) }
                }
            } else {
                ContentUnavailableView {
                    Label("Make room for your next idea.", systemImage: "curlybraces")
                } description: { Text("Open a file in the sidebar, create something new, or bring your own project.") } actions: {
                    Button("New File") { workspace.sheet = .newFile }.buttonStyle(.borderedProminent)
                    Button("Open Project…") { workspace.openFolder() }
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
                if workspace.showOutput { OutputPanel(workspace: workspace).frame(height: 205) }
            }
            statusBar
        }
    }
    private var documentTabs: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 0) {
                    ForEach(workspace.documents) { document in
                        HStack(spacing: 8) {
                            Button { workspace.activeID = document.id } label: {
                                HStack(spacing: 7) { Image(systemName: document.language.symbol).foregroundStyle(document.language.tint); Text(document.name).lineLimit(1); if document.dirty { Circle().fill(.secondary).frame(width: 5, height: 5) } }
                            }.buttonStyle(.plain).accessibilityLabel("Open \(document.name)")
                            Button { workspace.close(document) } label: { Image(systemName: "xmark").font(.system(size: 8)) }.buttonStyle(.plain).foregroundStyle(.tertiary).help("Close \(document.name)")
                        }.font(.system(size: 11)).padding(.horizontal, 13).frame(height: 38)
                            .background(workspace.activeID == document.id ? Color(nsColor: .textBackgroundColor) : Color.clear)
                            .overlay(alignment: .top) { if workspace.activeID == document.id { Color.accentColor.frame(height: 2) } }
                        Divider().frame(height: 22)
                    }
                }
            }
            Button { workspace.sheet = .commands } label: { Image(systemName: "ellipsis") }.buttonStyle(.plain).padding(.horizontal, 13).help("Commands · ⌘K").accessibilityLabel("Commands")
        }.background(.bar)
    }
    private var inlineObservation: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "lightbulb").foregroundStyle(.orange).padding(.top, 2)
            VStack(alignment: .leading, spacing: 5) {
                HStack { Text("A thought on your code").font(.system(size: 11, weight: .semibold)); Spacer(); Text("Pi · Codex").font(.system(size: 9)).foregroundStyle(.secondary) }
                Text(.init(workspace.observation.components(separatedBy: "\n\n").first ?? workspace.observation)).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(5).textSelection(.enabled)
            }
            Button { workspace.observation = "" } label: { Image(systemName: "xmark").font(.system(size: 9)) }.buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Dismiss observation")
        }.padding(14).background(Color.accentColor.opacity(0.07)).overlay(alignment: .top) { Divider() }
    }
    private var statusBar: some View {
        HStack(spacing: 14) {
            Image(systemName: "checkmark.circle").foregroundStyle(.secondary)
            Text(workspace.dirtyCount == 0 ? "Saved" : "\(workspace.dirtyCount) unsaved · drafts protected")
            Spacer()
            if let document = workspace.active { Text("Ln \(document.line)"); Text("UTF-8"); Text(document.language.rawValue) }
            Button { workspace.showOutput.toggle() } label: { Image(systemName: "rectangle.bottomthird.inset.filled") }.buttonStyle(.plain).help("Toggle output · ⌘J")
        }.font(.system(size: 9)).foregroundStyle(.secondary).padding(.horizontal, 13).frame(height: 25).background(.bar)
    }
}

struct ProjectSidebar: View {
    @Bindable var workspace: Workspace
    var body: some View {
        VStack(spacing: 0) {
            HStack { Text("PROJECT").font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary); Spacer(); Button { workspace.showSearch.toggle() } label: { Image(systemName: "magnifyingglass") }.help("Find a file"); Button { workspace.sheet = .newFile } label: { Image(systemName: "plus") }.help("New File").accessibilityLabel("New File") }.buttonStyle(.plain).padding(.horizontal, 15).frame(height: 40)
            if workspace.showSearch { TextField("Find files…", text: $workspace.search).textFieldStyle(.roundedBorder).padding(.horizontal, 10).padding(.bottom, 9) }
            List(selection: Binding(get: { workspace.active?.url.path }, set: { path in if let path { workspace.open(URL(fileURLWithPath: path)) } })) {
                if workspace.showSearch && !workspace.search.isEmpty {
                    ForEach(workspace.entries.flatMap(\.flattened).filter { !$0.isDirectory && workspace.relative($0.url).localizedCaseInsensitiveContains(workspace.search) }) { entry in fileRow(entry) }
                } else {
                    OutlineGroup(workspace.entries, children: \.children) { entry in fileRow(entry) }
                }
            }.listStyle(.sidebar)
            VStack(alignment: .leading, spacing: 10) {
                Label("Your workspace, your pace.", systemImage: "leaf").font(.system(size: 11, weight: .medium))
                Text("Swift, JavaScript, Python, or something new. Your tutor follows the idea, not the language.").font(.system(size: 11)).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                Button { workspace.sheet = .assignment } label: { HStack { Text("Set your goal"); Image(systemName: "arrow.up.right") } }.buttonStyle(.plain).font(.system(size: 10)).foregroundStyle(Color.accentColor)
            }.padding(15).frame(maxWidth: .infinity, alignment: .leading).background(Color.accentColor.opacity(0.05)).clipShape(RoundedRectangle(cornerRadius: 9)).padding(12)
            HStack { Button { NSWorkspace.shared.activateFileViewerSelecting([workspace.root]) } label: { Label("Reveal in Finder", systemImage: "folder") }; Spacer(); Button { workspace.sheet = .settings } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings") }.buttonStyle(.plain).font(.system(size: 10)).foregroundStyle(.secondary).padding(14)
        }
    }
    private func fileRow(_ entry: ProjectEntry) -> some View {
        Label { Text(entry.name).lineLimit(1).font(.system(size: 11)) } icon: { Image(systemName: entry.isDirectory ? "folder" : CodeLanguage.detect(entry.name).symbol).foregroundStyle(entry.isDirectory ? .secondary : CodeLanguage.detect(entry.name).tint) }
            .tag(entry.isDirectory ? nil as String? : entry.url.path as String?)
            .contextMenu {
                if !entry.isDirectory { Button("Open") { workspace.open(entry.url) } }
                Button("Reveal in Finder") { NSWorkspace.shared.activateFileViewerSelecting([entry.url]) }
                Button("Copy Path") { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(entry.url.path, forType: .string) }
            }
    }
}

struct OutputPanel: View {
    @Bindable var workspace: Workspace
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 9) {
                Image(systemName: "terminal"); Text("OUTPUT").fontWeight(.semibold)
                if workspace.runner.running { ProgressView().controlSize(.mini); Text("Running").foregroundStyle(.secondary) }
                else if let code = workspace.runner.exitCode { Text("Exit \(code)").foregroundStyle(code == 0 ? .green : .orange) }
                Spacer()
                Button { workspace.runner.clear() } label: { Image(systemName: "trash") }.help("Clear output").accessibilityLabel("Clear output")
                Button { workspace.showOutput = false } label: { Image(systemName: "xmark") }.help("Hide output").accessibilityLabel("Hide output")
            }.buttonStyle(.plain).font(.system(size: 9)).foregroundStyle(.secondary).padding(.horizontal, 13).frame(height: 31).background(.bar)
            ScrollViewReader { proxy in
                GeometryReader { geometry in
                ScrollView([.vertical, .horizontal]) {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(workspace.runner.output).font(.system(size: 11, design: .monospaced)).textSelection(.enabled).fixedSize(horizontal: true, vertical: true).padding(.horizontal, 13).padding(.top, 13).accessibilityIdentifier("runOutput")
                        Color.clear.frame(width: 1, height: 13).id("outputEnd")
                    }.frame(minWidth: geometry.size.width, minHeight: geometry.size.height, alignment: .topLeading)
                }.background(Color(nsColor: .textBackgroundColor)).onChange(of: workspace.runner.output) { _, _ in proxy.scrollTo("outputEnd", anchor: .bottomLeading) }
                }
            }
            HStack(spacing: 8) {
                Text("❯").foregroundStyle(Color.accentColor)
                TextField(workspace.runner.running ? "Send input to the running program…" : "Run a command in this project…", text: $workspace.commandText).textFieldStyle(.plain).font(.system(size: 11, design: .monospaced)).onSubmit { workspace.runCommand() }.accessibilityLabel("Terminal command")
                Button { workspace.runCommand() } label: { Image(systemName: "return") }.buttonStyle(.plain).help("Run command or send input")
            }.padding(.horizontal, 13).frame(height: 32).background(.bar)
        }
    }
}
