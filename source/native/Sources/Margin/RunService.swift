import Foundation
import Observation
import Darwin

@MainActor @Observable final class RunService {
    var output = "Your project runs on this Mac. Choose a file and press ⌘R.\n"
    var running = false
    var command = ""
    var exitCode: Int32?
    @ObservationIgnored private var process: Process?
    @ObservationIgnored private var inputPipe: Pipe?
    @ObservationIgnored private var outputPipe: Pipe?
    @ObservationIgnored private var timeout: Task<Void, Never>?
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored var onFinish: (() -> Void)?
    func run(_ command: String, in directory: URL, timeoutSeconds: Double = 120) {
        guard !running else { return }
        self.command = command; self.output = "❯ \(command)\n\n"; self.exitCode = nil
        let p = Process(), output = Pipe(), input = Pipe(), token = UUID(); generation = token
        p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-l", "-c", command]
        p.currentDirectoryURL = directory
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = MarginPaths.node.deletingLastPathComponent().path + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["TERM"] = "dumb"; env["NO_COLOR"] = "1"; env["PYTHONUNBUFFERED"] = "1"
        p.environment = env; p.standardOutput = output; p.standardError = output; p.standardInput = input
        self.process = p; self.inputPipe = input; self.outputPipe = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData; guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            let text = String(decoding: data, as: UTF8.self)
            Task { @MainActor [weak self] in
                guard let self, self.generation == token else { return }
                self.output += text
                if self.output.utf8.count > 500000 { self.output = String(decoding: self.output.utf8.suffix(450000), as: UTF8.self) + "\nOutput limit reached.\n"; self.stop() }
            }
        }
        p.terminationHandler = { [weak self] ended in
            Task { @MainActor [weak self] in
                guard let self, self.generation == token else { return }
                self.timeout?.cancel(); self.running = false; self.exitCode = ended.terminationStatus
                self.output += "\nProcess exited with code \(ended.terminationStatus).\n"
                self.process = nil; self.inputPipe = nil; self.onFinish?()
            }
        }
        do { try p.run(); running = true }
        catch { self.output += error.localizedDescription; self.process = nil; return }
        timeout = Task { try? await Task.sleep(for: .seconds(timeoutSeconds)); guard !Task.isCancelled, self.generation == token, self.running else { return }; self.output += "\nStopped after \(Int(timeoutSeconds)) seconds.\n"; self.stop() }
    }
    func sendInput(_ text: String) {
        guard let inputPipe else { return }
        do { try inputPipe.fileHandleForWriting.write(contentsOf: Data((text + "\n").utf8)); output += text + "\n" }
        catch { output += "\n" + error.localizedDescription }
    }
    func stop() {
        guard let process, process.isRunning else { return }
        let parent = process.processIdentifier
        // Stop only descendants of the process created by this workspace.
        let probe = Process(), pipe = Pipe(); probe.executableURL = URL(fileURLWithPath: "/bin/ps"); probe.arguments = ["-axo", "pid=,ppid="]; probe.standardOutput = pipe
        var descendants: [pid_t] = []
        if (try? probe.run()) != nil {
            let data = pipe.fileHandleForReading.readDataToEndOfFile(); probe.waitUntilExit()
            let pairs = String(decoding: data, as: UTF8.self).split(separator: "\n").compactMap { line -> (pid_t, pid_t)? in
                let values = line.split(whereSeparator: \.isWhitespace).compactMap { Int32($0) }
                return values.count == 2 ? (values[0], values[1]) : nil
            }
            var frontier: [pid_t] = [parent]
            while let id = frontier.popLast() { let children = pairs.filter { $0.1 == id }.map(\.0); descendants += children; frontier += children }
        }
        descendants.reversed().forEach { kill($0, SIGTERM) }; process.terminate()
        let ids = descendants + [parent]
        Task { try? await Task.sleep(for: .milliseconds(700)); for id in ids where kill(id, 0) == 0 { kill(id, SIGKILL) } }
    }
    func clear() { output = "" }
}
