import XCTest
@testable import Margin

final class MarginTests: XCTestCase {
    func testLanguageDetectionIsNotPythonSpecific() {
        XCTAssertEqual(CodeLanguage.detect("App.swift"), .swift)
        XCTAssertEqual(CodeLanguage.detect("app.tsx"), .typescript)
        XCTAssertEqual(CodeLanguage.detect("index.mjs"), .javascript)
        XCTAssertEqual(CodeLanguage.detect("main.cpp"), .cpp)
        XCTAssertEqual(CodeLanguage.detect("main.rs"), .rust)
        XCTAssertEqual(CodeLanguage.detect("styles.css"), .css)
        XCTAssertEqual(CodeLanguage.detect("notes.txt"), .text)
    }
    func testRunPlansUseNativeToolsAndQuoteFilePaths() {
        let file = URL(fileURLWithPath: "/tmp/a folder/it's mine.swift")
        let plan = RunPlan.make(file: file)
        XCTAssertEqual(plan?.label, "Swift")
        XCTAssertEqual(plan?.command, "xcrun swift '/tmp/a folder/it'\\''s mine.swift'")
        XCTAssertNil(RunPlan.make(file: URL(fileURLWithPath: "/tmp/style.css")))
    }
    func testTypeScriptUsesBundledTSX() {
        let plan = RunPlan.make(file: URL(fileURLWithPath: "/tmp/example.ts"), node: URL(fileURLWithPath: "/app/Runtime/node"), resources: URL(fileURLWithPath: "/app/Resources"))
        XCTAssertEqual(plan?.command, "'/app/Runtime/node' '/app/Resources/Harness/node_modules/tsx/dist/cli.mjs' '/tmp/example.ts'")
    }
    func testShellQuotePreservesSpecialCharacters() throws {
        let input = "a b'c\"d$(printf injected);echo no"
        let p = Process(), output = Pipe(); p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-c", "printf '%s' " + shellQuote(input)]; p.standardOutput = output
        try p.run(); let data = output.fileHandleForReading.readDataToEndOfFile(); p.waitUntilExit()
        XCTAssertEqual(String(decoding: data, as: UTF8.self), input)
    }
    func testProjectTreeSkipsBuildDirectoriesAndSymlinkRecursion() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        try FileManager.default.createDirectory(at: root.appendingPathComponent("node_modules"), withIntermediateDirectories: true)
        try "let x = 1".write(to: root.appendingPathComponent("main.swift"), atomically: true, encoding: .utf8)
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("loop"), withDestinationURL: root)
        let entries = ProjectEntry.read(root)
        XCTAssertEqual(entries.count, 2); XCTAssertTrue(entries.allSatisfy { !$0.isDirectory }); XCTAssertFalse(entries.map(\.name).contains("node_modules"))
    }
    @MainActor func testRealJavaScriptAndInputOutput() async throws {
        let service = RunService()
        service.run("/usr/local/bin/node -e 'console.log(6 * 7)'", in: FileManager.default.temporaryDirectory)
        for _ in 0..<100 { if !service.running { break }; try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(service.exitCode, 0); XCTAssertTrue(service.output.contains("42"))
    }
    @MainActor func testInfiniteLoopTimeoutDoesNotBlockUI() async throws {
        let service = RunService()
        service.run("/usr/local/bin/node -e 'while(true) {}'", in: FileManager.default.temporaryDirectory, timeoutSeconds: 1)
        for _ in 0..<100 { if !service.running { break }; try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertFalse(service.running); XCTAssertTrue(service.output.contains("Stopped after 1 seconds"))
    }
    @MainActor func testProgramReceivesStandardInput() async throws {
        let service = RunService()
        service.run("read -r margin_reply; printf 'Received: %s\\n' \"$margin_reply\"", in: FileManager.default.temporaryDirectory)
        defer { service.stop() }
        service.sendInput("Hello from Margin")
        for _ in 0..<100 { if !service.running { break }; try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(service.exitCode, 0)
        XCTAssertTrue(service.output.contains("Received: Hello from Margin"))
    }
    @MainActor func testCancelledPiRequestDiscardsLateStreamingEvents() throws {
        let client = PiClient()
        client.receive(Data("{\"type\":\"status\",\"subscription\":true,\"models\":[]}\n".utf8))
        var received: [String] = []
        let id = client.prompt([:]) { _, value in received.append(value) }
        let delta = try JSONSerialization.data(withJSONObject: ["id": id, "type": "delta", "text": "first"])
        // JSON may arrive split across pipe reads.
        client.receive(delta.prefix(10))
        XCTAssertTrue(received.isEmpty)
        client.receive(delta.dropFirst(10) + Data([10]))
        XCTAssertEqual(received, ["first"])
        client.abort(id)
        client.receive(delta + Data([10]))
        XCTAssertEqual(received, ["first"])
        client.receive(try JSONSerialization.data(withJSONObject: ["id": id, "type": "error", "message": "Request stopped."]) + Data([10]))
        XCTAssertTrue(client.loginMessage.isEmpty)
    }
    @MainActor func testWorkspaceDraftsSurviveRelaunch() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        setenv("MARGIN_DATA_DIR", directory.path, 1)
        defer { unsetenv("MARGIN_DATA_DIR"); try? FileManager.default.removeItem(at: directory) }
        let first = Workspace()
        XCTAssertEqual(first.active?.language, .swift)
        first.active?.text = "// An unsaved native draft\nlet answer = 42"
        first.persist()
        let second = Workspace()
        XCTAssertEqual(second.active?.text, first.active?.text)
        XCTAssertTrue(second.active?.dirty == true)
        XCTAssertTrue(second.save())
        XCTAssertFalse(second.active?.dirty ?? true)
        XCTAssertEqual(try String(contentsOf: second.active!.url), second.active?.text)
    }
    @MainActor func testSavingCleanEditorPreservesNewerDiskContents() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        setenv("MARGIN_DATA_DIR", directory.path, 1)
        defer { unsetenv("MARGIN_DATA_DIR"); try? FileManager.default.removeItem(at: directory) }
        let workspace = Workspace()
        let document = try XCTUnwrap(workspace.active)
        try "// Changed by another editor".write(to: document.url, atomically: true, encoding: .utf8)
        XCTAssertTrue(workspace.save())
        XCTAssertEqual(document.text, "// Changed by another editor")
        XCTAssertEqual(try String(contentsOf: document.url), document.text)
    }
}
