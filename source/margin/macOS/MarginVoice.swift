import AVFoundation
import Foundation

// Narration arrives through stdin. No microphone access or cloud speech service.
@MainActor final class Narrator: NSObject, @preconcurrency AVSpeechSynthesizerDelegate {
    let synthesizer = AVSpeechSynthesizer()
    var finished = false
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) { finished = true }
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) { finished = true }
    func run(_ text: String) {
        synthesizer.delegate = self
        let utterance = AVSpeechUtterance(string: text)
        utterance.rate = 0.48
        synthesizer.speak(utterance)
        let deadline = Date(timeIntervalSinceNow: 300)
        while !finished && Date() < deadline { RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.05)) }
    }
}
let narrator = Narrator()
let input = FileHandle.standardInput.readDataToEndOfFile()
if let text = String(data: input, encoding: .utf8), !text.isEmpty { narrator.run(String(text.prefix(6000))) }
