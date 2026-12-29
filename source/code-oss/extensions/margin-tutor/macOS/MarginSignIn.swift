import AppKit

// Read from stdin so the authorization request never appears in process arguments.
let input = FileHandle.standardInput.readDataToEndOfFile()
guard input.count <= 8192, let raw = String(data: input, encoding: .utf8),
      raw.hasPrefix("https://auth.openai.com/oauth/authorize?"),
      let url = URL(string: raw, encodingInvalidCharacters: false),
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
      parts.fragment == nil, let items = parts.queryItems else { exit(1) }

func parameter(_ name: String) -> String? {
    let matches = items.filter { $0.name == name }
    return matches.count == 1 ? matches.first?.value : nil
}

guard parameter("response_type") == "code",
      parameter("redirect_uri") == "http://localhost:1455/auth/callback",
      parameter("code_challenge_method") == "S256",
      ["client_id", "state", "code_challenge"].allSatisfy({ parameter($0)?.isEmpty == false })
else { exit(1) }

// Integration tests can check the packaged request and browser without starting a login.
if CommandLine.arguments.dropFirst().elementsEqual(["--check"]) {
    exit(NSWorkspace.shared.urlForApplication(toOpen: url) == nil ? 2 : 0)
}
exit(NSWorkspace.shared.open(url) ? 0 : 2)
