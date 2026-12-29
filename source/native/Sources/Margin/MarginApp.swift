import SwiftUI
import AppKit

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate {
    weak var workspace: Workspace?
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply { workspace?.shutdown(); return .terminateNow }
    func applicationDidBecomeActive(_ notification: Notification) { workspace?.refreshFiles() }
}

@main @MainActor struct MarginApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    @State private var workspace = Workspace()
    var body: some Scene {
        Window("Margin", id: "workspace") {
            WorkspaceView(workspace: workspace)
                .frame(minWidth: 1000, minHeight: 650)
                .preferredColorScheme(workspace.appearance == "dark" ? .dark : workspace.appearance == "light" ? .light : nil)
                .onAppear { delegate.workspace = workspace; workspace.start() }
        }
        .defaultSize(width: 1450, height: 920)
        .windowToolbarStyle(.unified)
        .commands {
            CommandGroup(replacing: .newItem) {
                Button("New File…") { workspace.sheet = .newFile }.keyboardShortcut("n")
                Button("Open Project…") { workspace.openFolder() }.keyboardShortcut("o")
                Button("Open Files…") { workspace.openFiles() }.keyboardShortcut("o", modifiers: [.command, .shift])
            }
            CommandGroup(replacing: .saveItem) {
                Button("Save") { workspace.save() }.keyboardShortcut("s").disabled(workspace.active == nil)
                Button("Save All") { for doc in workspace.documents where doc.dirty { workspace.save(doc) } }.keyboardShortcut("s", modifiers: [.command, .option])
            }
            CommandGroup(replacing: .appSettings) { Button("Settings…") { workspace.sheet = .settings }.keyboardShortcut(",") }
            CommandGroup(after: .textEditing) {
                Button("Find in File…") {
                    let action = NSMenuItem(); action.tag = NSTextFinder.Action.showFindInterface.rawValue
                    NSApp.sendAction(#selector(NSTextView.performFindPanelAction(_:)), to: nil, from: action)
                }.keyboardShortcut("f")
            }
            CommandMenu("Run") {
                Button(workspace.runner.running ? "Stop" : "Run Current File") { workspace.run() }.keyboardShortcut("r")
                Button("Review My Code") { workspace.reviewNow() }.keyboardShortcut("r", modifiers: [.command, .shift])
                Button("Explain Selection") { workspace.ask("Explain the selected code and why it works. If nothing is selected, explain the main idea of the active file.") }.keyboardShortcut("e", modifiers: [.command, .shift])
            }
            CommandGroup(after: .toolbar) {
                Button("Commands…") { workspace.sheet = .commands }.keyboardShortcut("k")
                Button("Toggle Tutor") { workspace.showTutor.toggle() }.keyboardShortcut("j", modifiers: [.command, .option])
                Button("Toggle Output") { workspace.showOutput.toggle() }.keyboardShortcut("j")
            }
        }
    }
}
