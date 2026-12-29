import AppKit
import Foundation
import Observation
import UniformTypeIdentifiers

@MainActor @Observable final class Workspace {
    var root: URL
    var entries: [ProjectEntry] = []
    var documents: [EditorDocument] = []
    var activeID: UUID?
    var assignment = "Build something you want to understand. Tell your tutor the goal or paste your assignment here. Ask for hints, review, or an explanation as you work."
    var messages: [ChatMessage] = []
    var draftMessage = ""
    var observation = ""
    var observationFile = ""
    var observing = false
    var chatting = false
    var error: String?
    var showTutor = true
    var showOutput = true
    var search = ""
    var showSearch = false
    var sheet: WorkspaceSheet?
    var gotoLine: Int?
    var commandText = ""
    var model: String { didSet { UserDefaults.standard.set(model, forKey: "piModel") } }
    var effort: String { didSet { UserDefaults.standard.set(effort, forKey: "piEffort") } }
    var live: Bool { didSet { UserDefaults.standard.set(live, forKey: "liveGuidance"); if !live { cancelObservation() } else { scheduleObservation() } } }
    var fontSize: Double { didSet { UserDefaults.standard.set(fontSize, forKey: "editorFontSize") } }
    var appearance: String { didSet { UserDefaults.standard.set(appearance, forKey: "appearance") } }
    var customCommand: String { didSet { UserDefaults.standard.set(customCommand, forKey: "customCommand") } }
    let pi = PiClient()
    let runner = RunService()
    @ObservationIgnored private var saveTask: Task<Void, Never>?
    @ObservationIgnored private var observeTask: Task<Void, Never>?
    @ObservationIgnored private var observeID: String?
    @ObservationIgnored private var chatID: String?
    @ObservationIgnored private var lastObservation = Date.distantPast
    @ObservationIgnored private var revision = UUID()
    @ObservationIgnored private var didStart = false
    init() {
        let prefs = UserDefaults.standard
        model = prefs.string(forKey: "piModel") ?? "gpt-5.6-sol"
        effort = prefs.string(forKey: "piEffort") ?? "medium"
        live = prefs.object(forKey: "liveGuidance") == nil ? true : prefs.bool(forKey: "liveGuidance")
        fontSize = prefs.object(forKey: "editorFontSize") == nil ? 14 : prefs.double(forKey: "editorFontSize")
        appearance = prefs.string(forKey: "appearance") ?? "system"
        customCommand = prefs.string(forKey: "customCommand") ?? ""
        root = MarginPaths.data.appendingPathComponent("Learning Workspace")
        try? FileManager.default.createDirectory(at: MarginPaths.data, withIntermediateDirectories: true)
        if let data = try? Data(contentsOf: MarginPaths.snapshot), let snapshot = try? JSONDecoder().decode(WorkspaceSnapshot.self, from: data), FileManager.default.fileExists(atPath: snapshot.root) {
            root = URL(fileURLWithPath: snapshot.root); assignment = snapshot.assignment; messages = snapshot.messages
            documents = snapshot.drafts.compactMap { draft in
                let url = URL(fileURLWithPath: draft.path)
                let document = EditorDocument(url: url, text: draft.text)
                document.savedText = draft.savedText
                if !document.dirty, let current = try? String(contentsOf: url, encoding: .utf8) { document.text = current; document.savedText = current }
                return document
            }
            activeID = documents.first { $0.url.path == snapshot.selected }?.id ?? documents.first?.id
        } else { createStarterProject() }
        refreshFiles()
        if documents.isEmpty, let first = entries.flatMap(\.flattened).first(where: { !$0.isDirectory && $0.name.hasSuffix(".swift") }) { open(first.url) }
        if messages.isEmpty { messages = [.init(role: "assistant", text: "Tell me what you’re building. I’ll follow your code, explain the tricky parts, and help you take the next step — in whichever language you choose.")] }
    }
    var active: EditorDocument? { documents.first { $0.id == activeID } }
    var title: String { root.lastPathComponent }
    var fileNames: [String] { entries.flatMap(\.flattened).filter { !$0.isDirectory }.map { relative($0.url) } }
    var activeRevision: String { "\(activeID?.uuidString ?? ""):\(revision)" }
    var dirtyCount: Int { documents.filter(\.dirty).count }
    func start() { guard !didStart else { return }; didStart = true; pi.start(); runner.onFinish = { [weak self] in self?.refreshFiles(); self?.scheduleObservation() } }
    func createStarterProject() {
        let fm = FileManager.default
        try? fm.createDirectory(at: root.appendingPathComponent("Lab 8-2"), withIntermediateDirectories: true)
        let examples: [String: String] = [
            "Welcome.swift": "// Welcome to your native macOS workspace.\n// Try changing the values, then press ⌘R.\n\nimport Foundation\n\nlet scores = [82, 91, 76, 95, 88]\nlet total = scores.reduce(0, +)\nlet average = Double(total) / Double(scores.count)\n\nprint(\"Your scores: \\(scores)\")\nprint(String(format: \"Average: %.1f\", average))\n",
            "playground.js": "// Same idea, another language.\nconst scores = [82, 91, 76, 95, 88];\nconst total = scores.reduce((sum, score) => sum + score, 0);\nconsole.log(`Average: ${total / scores.length}`);\n",
            "playground.ts": "// TypeScript runs with the bundled tsx runtime.\nconst greet = (name: string): string => `Hello, ${name}!`;\nconsole.log(greet(\"Margin\"));\n",
            "README.md": "# Your learning workspace\n\nOpen any project folder with ⌘O. Edit any text file, save with ⌘S, and run the current source with ⌘R.\n\nThe tutor uses Pi and your Codex subscription. Set your assignment in the tutor panel.\n\nJavaScript and TypeScript runtimes are bundled. Swift/C/C++ use Xcode Command Line Tools. Other languages use the tools installed on your Mac.\n\nThe Lab 8-2 folder contains the original Python exercise and story. Run the script from that folder.\n",
            "Lab 8-2/main.py": "# Lab 8-2: read once and average the words per line.\nwith open(\"ch08_textFile.txt\", encoding=\"utf-8\") as file:\n    for line in file:\n        # What belongs in the body of this loop?\n\nfor chars in file:\n    print(\"A\")\n"
        ]
        for (name, text) in examples {
            let url = root.appendingPathComponent(name)
            if !fm.fileExists(atPath: url.path) { try? text.write(to: url, atomically: true, encoding: .utf8) }
        }
        let story = root.appendingPathComponent("Lab 8-2/ch08_textFile.txt")
        if !fm.fileExists(atPath: story.path) { try? fm.copyItem(at: MarginPaths.resources.appendingPathComponent("ch08_textFile.txt"), to: story) }
        let welcome = root.appendingPathComponent("Welcome.swift")
        if let text = try? String(contentsOf: welcome, encoding: .utf8) { let doc = EditorDocument(url: welcome, text: text); documents = [doc]; activeID = doc.id }
    }
    func relative(_ url: URL) -> String { let prefix = root.path + "/"; return url.path.hasPrefix(prefix) ? String(url.path.dropFirst(prefix.count)) : url.lastPathComponent }
    func refreshFiles() { entries = ProjectEntry.read(root) }
    func open(_ url: URL) {
        if let existing = documents.first(where: { $0.url == url }) { activeID = existing.id; return }
        do {
            let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
            guard (attributes[.size] as? Int ?? 0) <= 2_000_000 else { throw NSError(domain: "Margin", code: 1, userInfo: [NSLocalizedDescriptionKey: "Choose a text file smaller than 2 MB."]) }
            let text = try String(contentsOf: url, encoding: .utf8)
            let document = EditorDocument(url: url, text: text); documents.append(document); activeID = document.id
            cancelObservation(); observation = ""; persistSoon()
        } catch { self.error = "Could not open \(url.lastPathComponent): \(error.localizedDescription)" }
    }
    func openFolder() {
        let panel = NSOpenPanel(); panel.canChooseDirectories = true; panel.canChooseFiles = false; panel.prompt = "Open Project"
        guard panel.runModal() == .OK, let url = panel.url else { return }
        guard saveOrKeepDraftsBeforeSwitch() else { return }
        root = url; customCommand = ""; documents = []; activeID = nil; messages = []; observation = ""; cancelObservation(); stopChat(); refreshFiles(); persist()
    }
    func openFiles() {
        let panel = NSOpenPanel(); panel.canChooseFiles = true; panel.canChooseDirectories = false; panel.allowsMultipleSelection = true
        if panel.runModal() == .OK { panel.urls.forEach(open) }
    }
    private func saveOrKeepDraftsBeforeSwitch() -> Bool {
        guard dirtyCount > 0 else { return true }
        let alert = NSAlert(); alert.messageText = "Save your open files before switching projects?"; alert.informativeText = "\(dirtyCount) file(s) have unsaved changes."
        alert.addButton(withTitle: "Save All"); alert.addButton(withTitle: "Cancel")
        guard alert.runModal() == .alertFirstButtonReturn else { return false }
        for document in documents where document.dirty { guard save(document) else { return false } }
        return true
    }
    @discardableResult func save(_ doc: EditorDocument? = nil) -> Bool {
        guard let document = doc ?? active else { return false }
        if let disk = try? String(contentsOf: document.url, encoding: .utf8), disk != document.savedText {
            if !document.dirty { document.text = disk; document.savedText = disk; persist(); return true }
            let alert = NSAlert(); alert.messageText = "This file changed on disk"; alert.informativeText = "Keep your editor changes or reload the newer file?"; alert.addButton(withTitle: "Keep My Changes"); alert.addButton(withTitle: "Reload File"); alert.addButton(withTitle: "Cancel")
            switch alert.runModal() {
            case .alertSecondButtonReturn: document.text = disk; document.savedText = disk; persist(); return true
            case .alertFirstButtonReturn: break
            default: return false
            }
        }
        do { try document.text.write(to: document.url, atomically: true, encoding: .utf8); document.savedText = document.text; persist(); refreshFiles(); return true }
        catch { self.error = error.localizedDescription; return false }
    }
    func newFile(named name: String) {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty, !clean.contains("/"), clean != ".", clean != ".." else { error = "Choose a filename without slashes."; return }
        let url = root.appendingPathComponent(clean)
        guard !FileManager.default.fileExists(atPath: url.path) else { error = "A file with that name already exists."; return }
        do { try "".write(to: url, atomically: true, encoding: .utf8); refreshFiles(); open(url); sheet = nil }
        catch { self.error = error.localizedDescription }
    }
    func close(_ document: EditorDocument) {
        if document.dirty {
            let alert = NSAlert(); alert.messageText = "Save changes to \(document.name)?"; alert.addButton(withTitle: "Save"); alert.addButton(withTitle: "Cancel"); alert.addButton(withTitle: "Discard Changes")
            switch alert.runModal() { case .alertFirstButtonReturn: guard save(document) else { return }; case .alertThirdButtonReturn: break; default: return }
        }
        documents.removeAll { $0.id == document.id }; if activeID == document.id { activeID = documents.last?.id }; persist()
    }
    func edited() { revision = UUID(); persistSoon(); scheduleObservation() }
    func persistSoon() { saveTask?.cancel(); saveTask = Task { try? await Task.sleep(for: .milliseconds(200)); guard !Task.isCancelled else { return }; persist() } }
    func persist() {
        let snapshot = WorkspaceSnapshot(root: root.path, selected: active?.url.path, drafts: documents.map { .init(path: $0.url.path, text: $0.text, savedText: $0.savedText) }, assignment: assignment, messages: Array(messages.suffix(80)))
        do { let data = try JSONEncoder().encode(snapshot); try data.write(to: MarginPaths.snapshot, options: .atomic) }
        catch { self.error = "Workspace drafts could not be saved: \(error.localizedDescription)" }
    }
    func run() {
        if runner.running { runner.stop(); return }
        if !customCommand.trimmingCharacters(in: .whitespaces).isEmpty {
            if let document = active, !save(document) { return }
            showOutput = true; runner.run(customCommand, in: root); return
        }
        guard let document = active, save(document) else { return }
        if document.language == .html { NSWorkspace.shared.open(document.url); return }
        guard let plan = RunPlan.make(file: document.url) else { error = "Use the terminal or set a project run command in Settings for this file."; return }
        showOutput = true; runner.run(plan.command, in: document.url.deletingLastPathComponent())
    }
    func runCommand() {
        if runner.running { let input = commandText; commandText = ""; runner.sendInput(input); return }
        let command = commandText.trimmingCharacters(in: .whitespacesAndNewlines); guard !command.isEmpty else { return }; commandText = ""
        runner.run(command, in: root, timeoutSeconds: 600)
    }
    func context(question: String, kind: String) -> [String: Any] {
        ["kind": kind, "model": model, "effort": effort, "assignment": assignment, "filename": active.map { relative($0.url) } ?? "No file open", "language": active?.language.rawValue ?? "General", "code": active?.text ?? "", "selection": active?.selectedText ?? "", "files": fileNames, "output": runner.output, "question": question, "history": Array(messages.suffix(10)).map { ["role": $0.role, "text": $0.text] }]
    }
    func ask(_ question: String? = nil) {
        let q = (question ?? draftMessage).trimmingCharacters(in: .whitespacesAndNewlines); guard !q.isEmpty, !chatting else { return }
        guard pi.ready && pi.subscription else { sheet = .settings; return }
        cancelObservation(); draftMessage = ""; showTutor = true
        let payload = context(question: q, kind: "chat")
        messages.append(.init(role: "user", text: q)); let answer = ChatMessage(role: "assistant", text: "", model: model); messages.append(answer); chatting = true
        chatID = pi.prompt(payload) { [weak self] type, text in
            guard let self, let i = self.messages.firstIndex(where: { $0.id == answer.id }) else { return }
            if type == "delta" { self.messages[i].text += text }
            else { self.messages[i].text = type == "error" ? "Couldn’t finish the response: \(text)" : text; self.chatting = false; self.chatID = nil; self.persist() }
        }
    }
    func stopChat() { pi.abort(chatID); chatID = nil; chatting = false; if messages.last?.role == "assistant", messages.last?.text.isEmpty == true { messages[messages.count - 1].text = "Response stopped." }; persistSoon() }
    func scheduleObservation() {
        cancelObservation(); guard live, pi.ready, pi.subscription, !chatting, let document = active, !document.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        let token = revision, docID = document.id
        let delay = max(3, 15 - Date().timeIntervalSince(lastObservation))
        observeTask = Task {
            try? await Task.sleep(for: .seconds(delay)); guard !Task.isCancelled, token == revision, activeID == docID, live, !chatting else { return }
            requestObservation(token: token, documentID: docID)
        }
    }
    func reviewNow() { cancelObservation(); guard active != nil else { return }; requestObservation(token: revision, documentID: activeID!) }
    private func requestObservation(token: UUID, documentID: UUID) {
        guard pi.ready, pi.subscription else { sheet = .settings; return }
        lastObservation = Date(); observing = true; observation = ""; observationFile = active?.name ?? ""
        observeID = pi.prompt(context(question: "Observe the current code in relation to the goal. Explain one useful next step in at most 90 words. Include line numbers only when directly supported by the code.", kind: "live")) { [weak self] type, text in
            guard let self, self.revision == token, self.activeID == documentID else { return }
            if type == "delta" { self.observation += text }
            else { self.observation = type == "error" ? "Pi couldn’t review this edit: \(text)" : text; self.observing = false; self.observeID = nil }
        }
    }
    func cancelObservation() { observeTask?.cancel(); pi.abort(observeID); observeID = nil; observing = false }
    func assignmentChanged() { persistSoon(); scheduleObservation() }
    func shutdown() { persist(); cancelObservation(); stopChat(); runner.stop(); pi.shutdown() }
}
enum WorkspaceSheet: String, Identifiable { case settings, assignment, newFile, commands; var id: String { rawValue } }
