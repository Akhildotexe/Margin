import SwiftUI
import AppKit

struct SettingsPanel: View {
    @Bindable var workspace: Workspace
    @Environment(\.dismiss) var dismiss
    @State private var redirect = ""
    var body: some View {
        VStack(spacing: 0) {
            PanelHeading(title: "Make yourself at home.", subtitle: "Native workspace. Your Codex subscription.") { dismiss() }
            Form {
                Section("Codex via Pi") {
                    LabeledContent("Connection") { Label(workspace.pi.connectionText, systemImage: workspace.pi.subscription ? "checkmark.circle.fill" : "person.crop.circle").foregroundStyle(workspace.pi.subscription ? Color.green : .secondary).font(.system(size: 11)) }
                    if workspace.pi.ready {
                        Picker("Model", selection: $workspace.model) { ForEach(workspace.pi.models) { model in Text(model.name).tag(model.id) } }
                        Picker("Thinking effort", selection: $workspace.effort) { Text("Low").tag("low"); Text("Medium").tag("medium"); Text("High").tag("high"); Text("Extra high").tag("xhigh") }
                    }
                    HStack {
                        Button(workspace.pi.subscription ? "Sign in again…" : "Sign in with ChatGPT") { workspace.pi.login() }.disabled(!workspace.pi.ready || workspace.pi.isLoggingIn)
                        Button("Reconnect Pi") { workspace.pi.reconnect() }
                        Spacer()
                    }
                    if workspace.pi.isLoggingIn {
                        HStack { ProgressView().controlSize(.small); Text(workspace.pi.loginMessage).font(.system(size: 11)); Spacer(); Button("Cancel") { workspace.pi.cancelLogin() } }
                        if let url = workspace.pi.loginURL { Link("Open sign-in in your browser", destination: url).font(.system(size: 11)) }
                        if !workspace.pi.loginPrompt.isEmpty { Text(workspace.pi.loginPrompt).font(.system(size: 11)).foregroundStyle(.secondary); SecureField("Redirect URL or authorization code", text: $redirect); Button("Complete Sign-in") { workspace.pi.submitLogin(redirect); redirect = "" }.disabled(redirect.isEmpty) }
                    } else if !workspace.pi.loginMessage.isEmpty { Text(workspace.pi.loginMessage).font(.system(size: 11)).foregroundStyle(.secondary) }
                    Text("Uses Pi’s existing ChatGPT OAuth sign-in on this Mac. No API key. Model requests count toward the limits of your Codex subscription.").font(.system(size: 11)).foregroundStyle(.secondary)
                }
                Section("Learning") {
                    Toggle("Live coaching as I type", isOn: $workspace.live)
                    Text("After you pause, the current file, selection, goal, project file names, and recent output are sent through Pi to Codex. Reviews are limited to one every 15 seconds. The tutor cannot change files or run commands.").font(.system(size: 11)).foregroundStyle(.secondary)
                }
                Section("Editor") {
                    Picker("Appearance", selection: $workspace.appearance) { Text("System").tag("system"); Text("Light").tag("light"); Text("Dark").tag("dark") }
                    HStack { Text("Text size"); Slider(value: $workspace.fontSize, in: 11...22, step: 1); Text("\(Int(workspace.fontSize)) pt").monospacedDigit().frame(width: 40) }
                }
                Section("Project run command") {
                    TextField("Automatic for the current file", text: $workspace.customCommand).font(.system(size: 11, design: .monospaced))
                    Text("Optional override, such as swift run, npm test, cargo run, or xcodebuild. Runs in the project folder. Leave blank to run the current source file. JavaScript and TypeScript are bundled; other languages use your installed tools.").font(.system(size: 11)).foregroundStyle(.secondary)
                }
            }.formStyle(.grouped)
        }.frame(width: 610, height: 680)
    }
}
struct PanelHeading: View {
    var title: String
    var subtitle: String
    var close: () -> Void
    var body: some View { HStack(alignment: .top) { VStack(alignment: .leading, spacing: 6) { Text(title).font(.system(size: 22, weight: .medium, design: .rounded)); Text(subtitle).font(.system(size: 12)).foregroundStyle(.secondary) }; Spacer(); Button(action: close) { Image(systemName: "xmark.circle.fill").foregroundStyle(.tertiary).font(.system(size: 18)) }.buttonStyle(.plain).keyboardShortcut(.cancelAction).accessibilityLabel("Close panel") }.padding(23) }
}
struct AssignmentPanel: View {
    @Bindable var workspace: Workspace
    @Environment(\.dismiss) var dismiss
    @State private var text = ""
    var body: some View {
        VStack(spacing: 0) {
            PanelHeading(title: "What are you working toward?", subtitle: "Paste an assignment, describe a feature, or set a learning goal.") { dismiss() }
            TextEditor(text: $text).font(.system(size: 13)).padding(10).background(Color(nsColor: .textBackgroundColor)).clipShape(RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).stroke(.secondary.opacity(0.2))).padding(.horizontal, 23).accessibilityLabel("Assignment instructions")
            HStack {
                Menu("Try a goal") {
                    Button("Swift fundamentals") { text = "Understand Swift collections, closures, and safe average calculations. Help me reason about my approach, including empty input, without writing the whole solution." }
                    Button("JavaScript fundamentals") { text = "Learn JavaScript arrays, functions, and reduce. Review my code as I type and guide me through mistakes one at a time." }
                    Button("Original Lab 8-2") { text = "Read ch08_textFile.txt once. Calculate the total number of lines and average words per line. Print the input filename and actual results. Extension: calculate average words per sentence and explain how sentence boundaries are defined." }
                    Button("Build a macOS app") { text = "Build a native macOS app in SwiftUI. Help me understand state, data flow, app architecture, and AppKit integration. Give small hints, explain tradeoffs, and let me do the coding." }
                }.fixedSize()
                Spacer()
                Button("Set Goal") { workspace.assignment = text.trimmingCharacters(in: .whitespacesAndNewlines); workspace.assignmentChanged(); dismiss() }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction).disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }.padding(23)
        }.frame(width: 620, height: 440).onAppear { text = workspace.assignment }
    }
}
struct NewFilePanel: View {
    @Bindable var workspace: Workspace
    @Environment(\.dismiss) var dismiss
    @State private var name = "Untitled.swift"
    var body: some View {
        VStack(spacing: 0) {
            PanelHeading(title: "Start with a blank page.", subtitle: "Create any text or source file in your project.") { dismiss() }
            VStack(alignment: .leading, spacing: 12) {
                TextField("Filename", text: $name).textFieldStyle(.roundedBorder).accessibilityIdentifier("newFileName")
                HStack { ForEach(["swift", "js", "ts", "py", "html"], id: \.self) { ext in Button(".\(ext)") { let base = (name as NSString).deletingPathExtension; name = (base.isEmpty ? "Untitled" : base) + "." + ext }.buttonStyle(.bordered).controlSize(.small) }; Spacer() }
                Text(workspace.root.path).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                HStack { Spacer(); Button("Create File") { workspace.newFile(named: name) }.buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction).disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
            }.padding(.horizontal, 23).padding(.bottom, 23)
        }.frame(width: 500)
    }
}
struct CommandPanel: View {
    @Bindable var workspace: Workspace
    @Environment(\.dismiss) var dismiss
    @State private var query = ""
    var body: some View {
        VStack(spacing: 0) {
            PanelHeading(title: "Find your next step.", subtitle: "Files and commands · ⌘K") { dismiss() }
            TextField("Search files and commands…", text: $query).textFieldStyle(.roundedBorder).padding(.horizontal, 23).accessibilityLabel("Search files and commands")
            ScrollView {
                VStack(spacing: 3) {
                    ForEach(commands.filter { query.isEmpty || $0.0.localizedCaseInsensitiveContains(query) }, id: \.0) { command in
                        Button { dismiss(); DispatchQueue.main.async { command.2() } } label: { HStack { Image(systemName: command.1).frame(width: 22); Text(command.0); Spacer(); Image(systemName: "return").font(.system(size: 9)).foregroundStyle(.tertiary) }.padding(9).contentShape(Rectangle()) }.buttonStyle(.plain)
                    }
                    Divider().padding(.vertical, 5)
                    ForEach(workspace.entries.flatMap(\.flattened).filter { !$0.isDirectory && (query.isEmpty || $0.name.localizedCaseInsensitiveContains(query)) }) { entry in
                        Button { workspace.open(entry.url); dismiss() } label: { HStack { Image(systemName: CodeLanguage.detect(entry.name).symbol).frame(width: 22).foregroundStyle(CodeLanguage.detect(entry.name).tint); Text(workspace.relative(entry.url)).lineLimit(1); Spacer() }.padding(9).contentShape(Rectangle()) }.buttonStyle(.plain)
                    }
                }.font(.system(size: 12)).padding(17)
            }
        }.frame(width: 560, height: 460)
    }
    private var commands: [(String, String, () -> Void)] {
        [("Open Project…", "folder", { workspace.openFolder() }), ("New File…", "doc.badge.plus", { workspace.sheet = .newFile }), ("Run Current File", "play", { workspace.run() }), ("Review My Code", "sparkle", { workspace.reviewNow() }), ("Edit Learning Goal…", "book.closed", { workspace.sheet = .assignment }), ("Settings…", "gearshape", { workspace.sheet = .settings })]
    }
}
