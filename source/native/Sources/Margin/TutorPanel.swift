import SwiftUI
import AppKit

struct TutorPanel: View {
    @Bindable var workspace: Workspace
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "sparkle").foregroundStyle(Color.accentColor)
                Text("Your coding companion").font(.system(size: 12, weight: .medium))
                Spacer()
                Button { workspace.showTutor = false } label: { Image(systemName: "sidebar.right") }.buttonStyle(.plain).foregroundStyle(.secondary).help("Hide tutor")
            }.padding(.horizontal, 18).frame(height: 39).background(.bar)
            HStack {
                Menu {
                    ForEach(workspace.pi.models) { model in Button(model.name) { workspace.model = model.id } }
                    Divider(); Button("Connection Settings…") { workspace.sheet = .settings }
                } label: { HStack(spacing: 5) { Text(workspace.pi.models.first(where: { $0.id == workspace.model })?.name ?? workspace.model).lineLimit(1); Image(systemName: "chevron.down").font(.system(size: 8)) } }.menuStyle(.borderlessButton).fixedSize().font(.system(size: 10))
                Spacer()
                Toggle("Live", isOn: $workspace.live).toggleStyle(.switch).controlSize(.mini).font(.system(size: 10)).help("Review edits after a pause; uses your Codex subscription")
            }.padding(.horizontal, 18).padding(.vertical, 12)
            ScrollViewReader { proxy in
                ScrollView {
                    VStack(alignment: .leading, spacing: 22) {
                        VStack(alignment: .leading, spacing: 9) {
                            Text("LEARN IN THE MAKING").font(.system(size: 8, weight: .medium)).tracking(1.8).foregroundStyle(.secondary)
                            Text("Let’s think it through.").font(.system(size: 25, weight: .regular, design: .rounded)).tracking(-0.8)
                            Text("A second pair of eyes.\nRoom to figure it out yourself.").font(.system(size: 12)).foregroundStyle(.secondary).lineSpacing(3)
                        }.padding(.top, 12)
                        Button { workspace.sheet = .assignment } label: {
                            HStack(alignment: .top, spacing: 8) {
                                Image(systemName: "book.closed").padding(.top, 1)
                                VStack(alignment: .leading, spacing: 5) { Text("YOUR GOAL").font(.system(size: 8, weight: .semibold)).tracking(1); Text(workspace.assignment).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(3) }
                                Spacer(minLength: 0); Image(systemName: "pencil").font(.system(size: 10))
                            }.padding(12).background(Color.accentColor.opacity(0.06)).clipShape(RoundedRectangle(cornerRadius: 8))
                        }.buttonStyle(.plain)
                        if !workspace.pi.subscription {
                            VStack(alignment: .leading, spacing: 10) {
                                Label("Bring your Codex subscription", systemImage: "person.crop.circle.badge.checkmark").font(.system(size: 12, weight: .medium))
                                Text("Sign in with ChatGPT through Pi. No API key to create or paste.").font(.system(size: 11)).foregroundStyle(.secondary)
                                Button("Connect Codex") { workspace.sheet = .settings }.buttonStyle(.borderedProminent).controlSize(.small)
                            }.padding(13).background(.quaternary.opacity(0.3)).clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                        if workspace.observing || !workspace.observation.isEmpty {
                            VStack(alignment: .leading, spacing: 9) {
                                HStack { Image(systemName: "lightbulb").foregroundStyle(.orange); Text("Noticed in \(workspace.observationFile)").lineLimit(1).font(.system(size: 10, weight: .medium)); Spacer(); if workspace.observing { ProgressView().controlSize(.mini) } }
                                if workspace.observation.isEmpty { Text("Reading your latest edit…").font(.system(size: 11)).foregroundStyle(.secondary) }
                                else { MarkdownBody(text: workspace.observation, size: 11) }
                            }.padding(12).background(Color.orange.opacity(0.05)).overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.orange.opacity(0.18))).clipShape(RoundedRectangle(cornerRadius: 8))
                        }
                        HStack { Text("CONVERSATION").font(.system(size: 8, weight: .semibold)).tracking(1.4); Spacer(); Button { workspace.messages = [.init(role: "assistant", text: "A fresh conversation. What would you like to work through?")]; workspace.persist() } label: { Image(systemName: "square.and.pencil") }.buttonStyle(.plain).help("New conversation").disabled(workspace.chatting) }.foregroundStyle(.secondary)
                        ForEach(workspace.messages) { message in
                            HStack(alignment: .top, spacing: 9) {
                                Image(systemName: message.role == "assistant" ? "sparkle" : "person.fill").font(.system(size: 11)).foregroundStyle(message.role == "assistant" ? Color.accentColor : .secondary).frame(width: 23, height: 23).background(Color.accentColor.opacity(0.08)).clipShape(RoundedRectangle(cornerRadius: 6))
                                VStack(alignment: .leading, spacing: 7) {
                                    HStack { Text(message.role == "assistant" ? "Margin" : "You").font(.system(size: 11, weight: .semibold)); if message.role == "assistant" { Text("PI · CODEX").font(.system(size: 7)).tracking(0.6).foregroundStyle(.tertiary) } }
                                    if message.text.isEmpty && workspace.chatting { HStack(spacing: 7) { ProgressView().controlSize(.mini); Text("Thinking it through…").font(.system(size: 11)).foregroundStyle(.secondary) } }
                                    else { MarkdownBody(text: message.text, size: 12) }
                                }
                            }.id(message.id)
                        }
                        Color.clear.frame(height: 1).id("chatEnd")
                    }.padding(.horizontal, 19).padding(.bottom, 16)
                }.onChange(of: workspace.messages.count) { _, _ in withAnimation { proxy.scrollTo("chatEnd", anchor: .bottom) } }
            }
            Divider()
            VStack(spacing: 10) {
                HStack(spacing: 6) {
                    Button { workspace.ask("Give me a small hint about my next step, without writing the full solution.") } label: { Label("A little hint", systemImage: "lightbulb") }
                    Button("Explain selection") { workspace.ask("Explain the selected code. If there is no selection, explain the key idea in this file.") }
                    Spacer(minLength: 0)
                }.buttonStyle(.bordered).controlSize(.mini).font(.system(size: 10)).disabled(workspace.chatting)
                VStack(spacing: 5) {
                    TextField("What’s on your mind?", text: $workspace.draftMessage, axis: .vertical).textFieldStyle(.plain).font(.system(size: 12)).lineLimit(2...5).onSubmit { workspace.ask() }.accessibilityIdentifier("tutorInput")
                    HStack {
                        Image(systemName: workspace.active?.language.symbol ?? "doc").font(.system(size: 9))
                        Text(workspace.active?.name ?? "No file open").font(.system(size: 9)).lineLimit(1).truncationMode(.middle)
                        if !(workspace.active?.selectedText.isEmpty ?? true) { Text("+ selection").font(.system(size: 8)).foregroundStyle(Color.accentColor) }
                        Spacer()
                        Button { if workspace.chatting { workspace.stopChat() } else { workspace.ask() } } label: { Image(systemName: workspace.chatting ? "stop.fill" : "arrow.up").font(.system(size: 11, weight: .semibold)).frame(width: 21, height: 21) }.buttonStyle(.borderedProminent).controlSize(.mini).disabled(!workspace.chatting && workspace.draftMessage.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty).accessibilityLabel(workspace.chatting ? "Stop response" : "Send message")
                    }.foregroundStyle(.secondary)
                }.padding(11).background(Color(nsColor: .textBackgroundColor)).clipShape(RoundedRectangle(cornerRadius: 8)).overlay(RoundedRectangle(cornerRadius: 8).stroke(.secondary.opacity(0.25)))
                HStack(spacing: 4) { Circle().fill(workspace.pi.ready && workspace.pi.subscription ? Color.green : Color.orange).frame(width: 4, height: 4); Text(workspace.pi.subscription ? "Your Codex plan · Pi harness" : workspace.pi.connectionText).lineLimit(1) }.font(.system(size: 9)).foregroundStyle(.secondary)
            }.padding(15).background(.bar)
        }.background(Color(nsColor: .controlBackgroundColor))
    }
}

struct MarkdownBody: View {
    var text: String
    var size: CGFloat = 12
    var body: some View {
        let pieces = text.components(separatedBy: "```")
        VStack(alignment: .leading, spacing: 9) {
            ForEach(Array(pieces.enumerated()), id: \.offset) { index, part in
                if index % 2 == 0 {
                    Text(.init(part)).font(.system(size: size)).foregroundStyle(.secondary).lineSpacing(4).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                } else {
                    let lines = part.components(separatedBy: "\n")
                    let label = lines.first ?? "code"
                    let code = lines.dropFirst().joined(separator: "\n").trimmingCharacters(in: .newlines)
                    VStack(alignment: .leading, spacing: 0) {
                        HStack { Text(label.isEmpty ? "CODE" : label).font(.system(size: 8)).foregroundStyle(.secondary); Spacer(); Button { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(code, forType: .string) } label: { Image(systemName: "doc.on.doc").font(.system(size: 9)) }.buttonStyle(.plain).help("Copy example") }.padding(8)
                        ScrollView(.horizontal) { Text(code).font(.system(size: size - 1, design: .monospaced)).textSelection(.enabled).padding(.horizontal, 9).padding(.bottom, 10) }
                    }.background(Color(nsColor: .textBackgroundColor)).clipShape(RoundedRectangle(cornerRadius: 6)).overlay(RoundedRectangle(cornerRadius: 6).stroke(.secondary.opacity(0.15)))
                }
            }
        }
    }
}
