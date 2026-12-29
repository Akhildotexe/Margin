import Foundation
import SwiftUI

enum CodeLanguage: String, CaseIterable, Codable {
    case swift = "Swift", javascript = "JavaScript", typescript = "TypeScript", python = "Python"
    case c = "C", cpp = "C++", rust = "Rust", go = "Go", java = "Java", shell = "Shell"
    case html = "HTML", css = "CSS", json = "JSON", markdown = "Markdown", text = "Plain Text"
    static func detect(_ filename: String) -> Self {
        switch URL(fileURLWithPath: filename).pathExtension.lowercased() {
        case "swift": return .swift
        case "js", "mjs", "cjs", "jsx": return .javascript
        case "ts", "tsx": return .typescript
        case "py": return .python
        case "c", "h": return .c
        case "cpp", "cc", "cxx", "hpp": return .cpp
        case "rs": return .rust
        case "go": return .go
        case "java": return .java
        case "sh", "zsh", "bash": return .shell
        case "html", "htm": return .html
        case "css", "scss": return .css
        case "json": return .json
        case "md", "markdown": return .markdown
        default: return .text
        }
    }
    var symbol: String {
        switch self {
        case .swift: return "swift"
        case .markdown, .text: return "doc.text"
        case .json: return "curlybraces"
        case .html, .css: return "globe"
        case .shell: return "terminal"
        default: return "chevron.left.forwardslash.chevron.right"
        }
    }
    var tint: Color {
        switch self {
        case .swift: return .orange
        case .javascript, .typescript: return .yellow
        case .python: return .blue
        case .html, .css: return .pink
        default: return .mint
        }
    }
    var isRunnable: Bool { ![.css, .json, .markdown, .text].contains(self) }
}

struct ProjectEntry: Identifiable, Hashable {
    let url: URL
    var children: [ProjectEntry]?
    var id: String { url.path }
    var name: String { url.lastPathComponent }
    var isDirectory: Bool { children != nil }
    static let excluded: Set<String> = [".git", "node_modules", ".build", ".swiftpm", "dist", "build", "release", ".DS_Store", ".venv", "venv", "__pycache__", "target"]
    static func read(_ directory: URL, depth: Int = 0) -> [ProjectEntry] {
        guard depth < 8, let urls = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey], options: [.skipsHiddenFiles]) else { return [] }
        return urls.filter { !excluded.contains($0.lastPathComponent) }.prefix(500).map { url in
            let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
            let folder = values?.isDirectory == true && values?.isSymbolicLink != true
            return ProjectEntry(url: url, children: folder ? read(url, depth: depth + 1) : nil)
        }.sorted { a, b in a.isDirectory == b.isDirectory ? a.name.localizedStandardCompare(b.name) == .orderedAscending : a.isDirectory }
    }
    var flattened: [ProjectEntry] { [self] + (children?.flatMap(\.flattened) ?? []) }
}

@MainActor @Observable final class EditorDocument: Identifiable {
    let id: UUID
    var url: URL
    var text: String
    var savedText: String
    var selection: NSRange = NSRange(location: 0, length: 0)
    init(url: URL, text: String, id: UUID = UUID()) { self.id = id; self.url = url; self.text = text; self.savedText = text }
    var name: String { url.lastPathComponent }
    var language: CodeLanguage { .detect(name) }
    var dirty: Bool { text != savedText }
    var selectedText: String { let ns = text as NSString; let r = NSIntersectionRange(selection, NSRange(location: 0, length: ns.length)); return ns.substring(with: r) }
    var line: Int { (text as NSString).substring(to: min(selection.location, (text as NSString).length)).components(separatedBy: "\n").count }
}

struct ChatMessage: Codable, Identifiable {
    var id: UUID = UUID()
    var role: String
    var text: String
    var date: Date = Date()
    var model: String?
}
struct PiModel: Codable, Identifiable, Hashable { var id: String; var name: String }
struct WorkspaceSnapshot: Codable {
    var root: String
    var selected: String?
    var drafts: [Draft]
    var assignment: String
    var messages: [ChatMessage]
    struct Draft: Codable { var path: String; var text: String; var savedText: String }
}

enum MarginPaths {
    static var data: URL {
        if let override = ProcessInfo.processInfo.environment["MARGIN_DATA_DIR"] { return URL(fileURLWithPath: override) }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Margin Native")
    }
    static var resources: URL {
        if let override = ProcessInfo.processInfo.environment["MARGIN_RESOURCES"] { return URL(fileURLWithPath: override) }
        return Bundle.main.resourceURL ?? URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent("Resources")
    }
    static var node: URL { resources.appendingPathComponent("Runtime/node") }
    static var harness: URL { resources.appendingPathComponent("Harness/bridge.mjs") }
    static var snapshot: URL { data.appendingPathComponent("workspace.json") }
}

func shellQuote(_ value: String) -> String { "'" + value.replacingOccurrences(of: "'", with: "'\\''") + "'" }
struct RunPlan: Equatable {
    var command: String
    var label: String
    static func make(file: URL, node: URL = MarginPaths.node, resources: URL = MarginPaths.resources, temporary: URL = FileManager.default.temporaryDirectory) -> RunPlan? {
        let f = shellQuote(file.path), n = shellQuote(node.path)
        let output = shellQuote(temporary.appendingPathComponent("margin-run-" + UUID().uuidString).path)
        switch CodeLanguage.detect(file.lastPathComponent) {
        case .swift: return .init(command: "xcrun swift \(f)", label: "Swift")
        case .javascript: return .init(command: "\(n) \(f)", label: "JavaScript")
        case .typescript: return .init(command: "\(n) \(shellQuote(resources.appendingPathComponent("Harness/node_modules/tsx/dist/cli.mjs").path)) \(f)", label: "TypeScript")
        case .python: return .init(command: "python3 \(f)", label: "Python")
        case .shell: return .init(command: "zsh \(f)", label: "Shell")
        case .c: return .init(command: "xcrun clang \(f) -o \(output) && \(output); code=$?; rm -f \(output); exit $code", label: "C")
        case .cpp: return .init(command: "xcrun clang++ -std=c++17 \(f) -o \(output) && \(output); code=$?; rm -f \(output); exit $code", label: "C++")
        case .rust: return .init(command: "rustc \(f) -o \(output) && \(output); code=$?; rm -f \(output); exit $code", label: "Rust")
        case .go: return .init(command: "go run \(f)", label: "Go")
        case .java: return .init(command: "java \(f)", label: "Java")
        default: return nil
        }
    }
}
