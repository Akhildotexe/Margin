import AppKit
import SwiftUI

struct NativeCodeEditor: NSViewRepresentable {
    @Bindable var document: EditorDocument
    let fontSize: Double
    var gotoLine: Int?
    var onEdit: () -> Void
    func sizeThatFits(_ proposal: ProposedViewSize, nsView: NSScrollView, context: Context) -> CGSize? {
        CGSize(width: proposal.width ?? 400, height: proposal.height ?? 300)
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView(); scroll.hasVerticalScroller = true; scroll.hasHorizontalScroller = true; scroll.autohidesScrollers = true
        scroll.borderType = .noBorder; scroll.backgroundColor = .textBackgroundColor
        let text = CodeTextView(frame: .zero)
        text.isRichText = false; text.isEditable = true; text.isSelectable = true; text.allowsUndo = true
        text.isAutomaticQuoteSubstitutionEnabled = false; text.isAutomaticDashSubstitutionEnabled = false
        text.isAutomaticTextReplacementEnabled = false; text.isAutomaticSpellingCorrectionEnabled = false
        text.isContinuousSpellCheckingEnabled = false; text.isGrammarCheckingEnabled = false
        text.isAutomaticLinkDetectionEnabled = false; text.usesFindBar = true; text.isIncrementalSearchingEnabled = true
        text.font = .monospacedSystemFont(ofSize: fontSize, weight: .regular); text.textColor = .textColor
        text.backgroundColor = .textBackgroundColor; text.insertionPointColor = .controlAccentColor
        text.textContainerInset = NSSize(width: 16, height: 20)
        text.minSize = NSSize(width: 0, height: 0); text.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        text.isVerticallyResizable = true; text.isHorizontallyResizable = true
        text.autoresizingMask = [.width]
        text.textContainer?.containerSize = NSSize(width: 100000, height: CGFloat.greatestFiniteMagnitude)
        text.textContainer?.widthTracksTextView = false
        text.delegate = context.coordinator; text.language = document.language
        text.setAccessibilityIdentifier("sourceEditor"); text.setAccessibilityLabel("Code editor for \(document.name)")
        text.string = document.text
        scroll.documentView = text
        let ruler = LineNumberRuler(textView: text); scroll.verticalRulerView = ruler; scroll.hasVerticalRuler = true; scroll.rulersVisible = true
        context.coordinator.textView = text; context.coordinator.ruler = ruler
        context.coordinator.highlight()
        return scroll
    }
    func updateNSView(_ view: NSScrollView, context: Context) {
        let coordinator = context.coordinator
        let switched = coordinator.parent.document.id != document.id
        coordinator.parent = self
        guard let text = coordinator.textView else { return }
        if switched || text.string != document.text {
            coordinator.updating = true
            if switched { text.undoManager?.removeAllActions() }
            text.string = document.text; text.language = document.language
            text.setAccessibilityLabel("Code editor for \(document.name)")
            text.setSelectedRange(NSIntersectionRange(document.selection, NSRange(location: 0, length: (document.text as NSString).length)))
            coordinator.updating = false; coordinator.highlight(); coordinator.ruler?.needsDisplay = true
        }
        if text.font?.pointSize != CGFloat(fontSize) { text.font = .monospacedSystemFont(ofSize: fontSize, weight: .regular); coordinator.highlight(); coordinator.ruler?.needsDisplay = true }
        if let line = gotoLine, coordinator.lastGoto != line {
            coordinator.lastGoto = line
            let lines = text.string.components(separatedBy: "\n"); let count = max(0, min(line - 1, lines.count - 1))
            let location = lines.prefix(count).reduce(0) { $0 + ($1 as NSString).length + 1 }
            text.setSelectedRange(NSRange(location: location, length: 0)); text.scrollRangeToVisible(text.selectedRange()); text.window?.makeFirstResponder(text)
        }
        if gotoLine == nil { coordinator.lastGoto = nil }
    }
    @MainActor final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: NativeCodeEditor
        weak var textView: CodeTextView?
        weak var ruler: LineNumberRuler?
        var updating = false
        var lastGoto: Int?
        private var highlightWork: DispatchWorkItem?
        init(_ parent: NativeCodeEditor) { self.parent = parent }
        func textDidChange(_ notification: Notification) {
            guard !updating, let textView else { return }
            parent.document.text = textView.string; parent.document.selection = textView.selectedRange()
            parent.onEdit(); ruler?.needsDisplay = true
            highlightWork?.cancel()
            let work = DispatchWorkItem { [weak self] in self?.highlight() }; highlightWork = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.12, execute: work)
        }
        func textViewDidChangeSelection(_ notification: Notification) { guard !updating, let textView else { return }; parent.document.selection = textView.selectedRange(); ruler?.needsDisplay = true }
        func highlight() {
            guard let text = textView, let storage = text.textStorage else { return }
            let content = text.string as NSString; let range = NSRange(location: 0, length: content.length)
            let font = NSFont.monospacedSystemFont(ofSize: parent.fontSize, weight: .regular)
            let paragraph = NSMutableParagraphStyle(); paragraph.lineSpacing = 6
            storage.beginEditing()
            storage.setAttributes([.font: font, .foregroundColor: NSColor.textColor, .paragraphStyle: paragraph], range: range)
            if content.length < 250000 {
                let keywords: String
                switch parent.document.language {
                case .swift: keywords = "import|let|var|func|class|struct|enum|protocol|extension|if|else|guard|return|for|in|while|switch|case|break|continue|throw|throws|try|catch|do|async|await|private|public|static|final|override|init|deinit|some|any|nil|true|false|self"
                case .python: keywords = "with|as|for|in|if|elif|else|def|class|return|import|from|try|except|finally|raise|while|break|continue|pass|and|or|not|is|lambda|yield|async|await|True|False|None"
                default: keywords = "let|var|const|function|return|class|struct|enum|interface|type|import|export|from|if|else|for|in|of|while|switch|case|break|continue|new|async|await|try|catch|throw|public|private|static|fn|mut|impl|use|pub|func|package|void|int|float|double|char|boolean|true|false|null|nil"
                }
                let rules: [(String, NSColor)] = [
                    ("\\b(" + keywords + ")\\b", .systemPurple),
                    ("\\b[0-9]+(?:\\.[0-9]+)?\\b", .systemOrange),
                    ("\\b[A-Za-z_][A-Za-z0-9_]*(?=\\s*\\()", .systemBlue),
                    ("\"(?:\\\\.|[^\"\\\\])*\"|'(?:\\\\.|[^'\\\\])*'|`(?:\\\\.|[^`\\\\])*`", .systemGreen),
                    (parent.document.language == .python || parent.document.language == .shell ? "(?m)#.*$" : "(?m)//.*$|/\\*[\\s\\S]*?\\*/", .secondaryLabelColor)
                ]
                for (pattern, color) in rules {
                    guard let regex = try? NSRegularExpression(pattern: pattern) else { continue }
                    for match in regex.matches(in: text.string, range: range) { storage.addAttribute(.foregroundColor, value: color, range: match.range) }
                }
            }
            storage.endEditing(); text.typingAttributes = [.font: font, .foregroundColor: NSColor.textColor, .paragraphStyle: paragraph]
        }
    }
}

@MainActor final class CodeTextView: NSTextView {
    var language: CodeLanguage = .text
    override func insertTab(_ sender: Any?) { insertText("    ", replacementRange: selectedRange()) }
    override func insertNewline(_ sender: Any?) {
        let ns = string as NSString; let position = min(selectedRange().location, ns.length)
        let start = ns.lineRange(for: NSRange(location: position, length: 0)).location
        let before = ns.substring(with: NSRange(location: start, length: position - start))
        var indent = String(before.prefix(while: { $0 == " " || $0 == "\t" }))
        let trimmed = before.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.hasSuffix("{") || (language == .python && trimmed.hasSuffix(":")) { indent += "    " }
        insertText("\n" + indent, replacementRange: selectedRange())
    }
}

@MainActor final class LineNumberRuler: NSRulerView {
    weak var editor: NSTextView?
    init(textView: NSTextView) {
        editor = textView
        super.init(scrollView: textView.enclosingScrollView, orientation: .verticalRuler)
        clientView = textView; ruleThickness = 48
        NotificationCenter.default.addObserver(self, selector: #selector(redraw), name: NSView.boundsDidChangeNotification, object: textView.enclosingScrollView?.contentView)
        textView.enclosingScrollView?.contentView.postsBoundsChangedNotifications = true
    }
    required init(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }
    @objc func redraw() { needsDisplay = true }
    override func drawHashMarksAndLabels(in rect: NSRect) {
        guard let editor, let layout = editor.layoutManager, let container = editor.textContainer else { return }
        NSColor.windowBackgroundColor.withAlphaComponent(0.6).setFill(); bounds.fill()
        let string = editor.string as NSString
        layout.ensureLayout(for: container)
        let glyphRange = layout.glyphRange(forBoundingRect: editor.visibleRect, in: container)
        let characterRange = layout.characterRange(forGlyphRange: glyphRange, actualGlyphRange: nil)
        var index = string.lineRange(for: NSRange(location: min(characterRange.location, string.length), length: 0)).location
        var number = string.substring(to: index).components(separatedBy: "\n").count
        let current = string.substring(to: min(editor.selectedRange().location, string.length)).components(separatedBy: "\n").count
        while index <= min(string.length, NSMaxRange(characterRange) + 1) {
            let lineRect: NSRect
            if index == string.length {
                guard string.length == 0 || string.hasSuffix("\n") || string.hasSuffix("\r") else { break }
                lineRect = layout.extraLineFragmentRect
            } else {
                let glyph = layout.glyphIndexForCharacter(at: index)
                var effective = NSRange()
                lineRect = layout.lineFragmentRect(forGlyphAt: glyph, effectiveRange: &effective, withoutAdditionalLayout: true)
            }
            let y = lineRect.minY + editor.textContainerInset.height - (scrollView?.contentView.bounds.minY ?? 0) + 1
            let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.monospacedDigitSystemFont(ofSize: (editor.font?.pointSize ?? 14) - 2, weight: .regular), .foregroundColor: number == current ? NSColor.labelColor : NSColor.tertiaryLabelColor]
            let label = "\(number)" as NSString; let size = label.size(withAttributes: attributes)
            label.draw(at: NSPoint(x: ruleThickness - size.width - 10, y: y), withAttributes: attributes)
            if index >= string.length { break }
            let line = string.lineRange(for: NSRange(location: index, length: 0)); let next = NSMaxRange(line)
            if next <= index { break }; index = next; number += 1
        }
    }
}
