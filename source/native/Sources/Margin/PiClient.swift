import AppKit
import Foundation
import Observation

@MainActor @Observable final class PiClient {
    var ready = false
    var subscription = false
    var models: [PiModel] = []
    var connectionText = "Starting Pi…"
    var loginMessage = ""
    var loginURL: URL?
    var loginPrompt = ""
    var isLoggingIn = false
    @ObservationIgnored private var process: Process?
    @ObservationIgnored private var input: Pipe?
    @ObservationIgnored private var output: Pipe?
    @ObservationIgnored private var errorPipe: Pipe?
    @ObservationIgnored private var buffer = Data()
    @ObservationIgnored private var callbacks: [String: (String, String) -> Void] = [:]
    @ObservationIgnored private var startupTimer: Task<Void, Never>?
    func start() {
        guard process == nil else { return }
        guard FileManager.default.isExecutableFile(atPath: MarginPaths.node.path) else { connectionText = "Bundled Pi runtime is missing. Rebuild the app."; return }
        let p = Process(), stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        p.executableURL = MarginPaths.node; p.arguments = [MarginPaths.harness.path]
        p.currentDirectoryURL = MarginPaths.data
        var environment = ProcessInfo.processInfo.environment
        environment["MARGIN_DATA_DIR"] = MarginPaths.data.path
        environment["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        p.environment = environment
        p.standardInput = stdin; p.standardOutput = stdout; p.standardError = stderr
        self.input = stdin; self.output = stdout; self.errorPipe = stderr; self.process = p
        stdout.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            Task { @MainActor [weak self] in self?.receive(data) }
        }
        stderr.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData; guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            let message = String(decoding: data, as: UTF8.self)
            Task { @MainActor [weak self] in if self?.ready != true { self?.connectionText = String(message.prefix(300)) } }
        }
        p.terminationHandler = { [weak self] ended in Task { @MainActor [weak self] in
            guard let self, self.process === ended else { return }; self.ready = false; self.process = nil
            self.connectionText = "Pi stopped. Reconnect in Settings."
            let waiting = self.callbacks; self.callbacks.removeAll()
            for cb in waiting.values { cb("error", "The Pi harness stopped. Reconnect in Settings.") }
        } }
        do { try p.run() } catch { process = nil; connectionText = error.localizedDescription }
        startupTimer = Task { try? await Task.sleep(for: .seconds(30)); guard !Task.isCancelled, !ready else { return }; connectionText = "Pi is taking longer than expected. Try reconnecting." }
    }
    func receive(_ data: Data) {
        buffer.append(data)
        while let index = buffer.firstIndex(of: 10) {
            let line = Data(buffer[..<index]); buffer.removeSubrange(...index)
            guard let value = try? JSONSerialization.jsonObject(with: line) as? [String: Any], let type = value["type"] as? String else { continue }
            let id = value["id"] as? String ?? ""
            switch type {
            case "status":
                ready = true; startupTimer?.cancel(); subscription = value["subscription"] as? Bool ?? false
                connectionText = subscription ? "Codex subscription connected" : "Sign in with ChatGPT"
                if let items = value["models"], let encoded = try? JSONSerialization.data(withJSONObject: items), let models = try? JSONDecoder().decode([PiModel].self, from: encoded) { self.models = models }
            case "delta": callbacks[id]?("delta", value["text"] as? String ?? "")
            case "done", "error":
                let cb = callbacks.removeValue(forKey: id)
                cb?(type, (value[type == "done" ? "text" : "message"] as? String) ?? "Pi request failed.")
                if cb == nil && type == "error" && id == "login" { loginMessage = value["message"] as? String ?? "Connection failed"; isLoggingIn = false }
            case "auth_event":
                if let event = value["event"] as? [String: Any] {
                    if let raw = event["url"] as? String, let url = URL(string: raw), url.scheme == "https", url.host == "auth.openai.com" {
                        loginURL = url; NSWorkspace.shared.open(url)
                    }
                    loginMessage = (event["instructions"] ?? event["message"]) as? String ?? "Complete the sign-in in your browser."
                }
            case "auth_prompt": loginPrompt = value["message"] as? String ?? "Paste the redirect URL from your browser."
            case "login_complete": isLoggingIn = false; loginPrompt = ""; loginMessage = "Connected with your Codex subscription."; loginURL = nil
            default: break
            }
        }
    }
    func send(_ command: [String: Any]) {
        guard let input, let data = try? JSONSerialization.data(withJSONObject: command) else { return }
        do { try input.fileHandleForWriting.write(contentsOf: data + Data([10])) }
        catch { connectionText = error.localizedDescription }
    }
    @discardableResult func prompt(_ context: [String: Any], onEvent: @escaping (String, String) -> Void) -> String {
        let id = UUID().uuidString
        guard ready, subscription else { onEvent("error", "Sign in with ChatGPT in Settings to use your Codex subscription."); return id }
        callbacks[id] = onEvent; var command = context; command["type"] = "prompt"; command["id"] = id; send(command); return id
    }
    func abort(_ id: String?) {
        guard let id else { return }; callbacks.removeValue(forKey: id); send(["type": "abort", "target": id])
    }
    func login() { isLoggingIn = true; loginMessage = "Opening ChatGPT sign-in…"; loginPrompt = ""; send(["id": "login", "type": "login"]) }
    func submitLogin(_ value: String) { send(["type": "auth_response", "value": value]); loginPrompt = "" }
    func cancelLogin() { send(["type": "cancel_login"]); isLoggingIn = false; loginPrompt = ""; loginURL = nil }
    func refreshStatus() { send(["id": "status", "type": "status"]) }
    func shutdown() {
        startupTimer?.cancel(); let waiting = callbacks; callbacks.removeAll()
        for callback in waiting.values { callback("error", "Pi connection restarted. Send your message again.") }
        output?.fileHandleForReading.readabilityHandler = nil; errorPipe?.fileHandleForReading.readabilityHandler = nil
        try? input?.fileHandleForWriting.close(); process?.terminate(); process = nil; ready = false
    }
    func reconnect() { shutdown(); buffer.removeAll(); connectionText = "Starting Pi…"; start() }
}
