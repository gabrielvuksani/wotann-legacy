import Foundation

// The Wotann computer-use sidecar. The Bun daemon spawns this per command to drive the Mac's native UI
// where AppleScript cannot reach (any app), through the Accessibility API and synthesized input - the
// desktop analogue of the browser's accessibility-tree perception. One JSON command in (argv[1]), one
// JSON result out (stdout); stateless per call, like the osascript runner: read the tree, then act on
// an element by role + title.
//
// It needs the Accessibility permission (System Settings > Privacy & Security > Accessibility). The
// daemon gates every command behind a plain-language consent (caution, always prompts), so a permission
// level never silently lets the agent operate your screen, and prompt injection cannot quietly act.
//
//   wotann-cu '{"cmd":"ax_tree"}'
//   wotann-cu '{"cmd":"ax_tree","app":"Safari"}'
//   wotann-cu '{"cmd":"windows"}'
//   wotann-cu '{"cmd":"focus_window","app":"Safari","title":"Example"}'
//   wotann-cu '{"cmd":"close_window","app":"TextEdit","title":"Untitled"}'
//   wotann-cu '{"cmd":"ax_click","role":"AXButton","title":"Send"}'
//   wotann-cu '{"cmd":"ax_set_value","role":"AXTextField","title":"Search","value":"hello"}'
//   wotann-cu '{"cmd":"screenshot"}'
//   wotann-cu '{"cmd":"screenshot","app":"TextEdit"}'
//   wotann-cu '{"cmd":"screenshot","maxDim":1600,"format":"jpeg"}'
//   wotann-cu '{"cmd":"click_point","x":240,"y":180,"imageWidth":1200,"imageHeight":800,"screenX":0,"screenY":0,"screenWidth":1200,"screenHeight":800}'
//   wotann-cu '{"cmd":"right_click_point","x":240,"y":180,"imageWidth":1200,"imageHeight":800,"screenX":0,"screenY":0,"screenWidth":1200,"screenHeight":800}'
//   wotann-cu '{"cmd":"double_click_point","x":240,"y":180,"imageWidth":1200,"imageHeight":800,"screenX":0,"screenY":0,"screenWidth":1200,"screenHeight":800}'
//   wotann-cu '{"cmd":"drag_point","fromX":240,"fromY":180,"toX":420,"toY":180,"imageWidth":1200,"imageHeight":800,"screenX":0,"screenY":0,"screenWidth":1200,"screenHeight":800}'
//   wotann-cu '{"cmd":"type","text":"hello"}'
//   wotann-cu '{"cmd":"key","key":"return"}'
//   wotann-cu '{"cmd":"shortcut","modifiers":["command"],"key":"f"}'
//   wotann-cu '{"cmd":"scroll","direction":"down","amount":5}'
//   wotann-cu '{"cmd":"embed_words","words":["coffee","espresso"]}'

func emit(_ object: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: object),
          let text = String(data: data, encoding: .utf8) else {
        print("{\"ok\":false,\"error\":\"could not encode the result\"}")
        return
    }
    print(text)
}

let arguments = CommandLine.arguments
guard arguments.count >= 2,
      let payload = arguments[1].data(using: .utf8),
      let command = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
      let cmd = command["cmd"] as? String else {
    emit(["ok": false, "error": "usage: wotann-cu '<json command>'"])
    exit(2)
}

switch cmd {
case "ax_tree":
    emit(readTree(app: command["app"] as? String))
case "windows":
    emit(listWindows())
case "focus_window":
    emit(focusWindow(app: command["app"] as? String, title: command["title"] as? String))
case "close_window":
    emit(closeWindow(app: command["app"] as? String, title: command["title"] as? String))
case "ax_click":
    emit(clickElement(role: command["role"] as? String, title: command["title"] as? String, app: command["app"] as? String))
case "ax_set_value":
    emit(setElementValue(role: command["role"] as? String, title: command["title"] as? String, value: command["value"] as? String ?? "", app: command["app"] as? String))
case "screenshot":
    emit(captureScreenshot(command: command))
case "embed_words":
    emit(embedWords(command: command))
case "click_point":
    emit(clickScreenshotPoint(command: command))
case "right_click_point":
    emit(rightClickScreenshotPoint(command: command))
case "double_click_point":
    emit(doubleClickScreenshotPoint(command: command))
case "drag_point":
    emit(dragScreenshotPoint(command: command))
case "type":
    emit(typeString(command["text"] as? String ?? ""))
case "key":
    emit(pressKey(command["key"] as? String ?? ""))
case "shortcut":
    emit(pressShortcut(command: command))
case "scroll":
    emit(scrollWheel(command: command))
case "ax_prompt":
    // Ask macOS for Accessibility permission (shows the system grant dialog if not yet trusted).
    emit(["ok": true, "trusted": accessibilityTrusted(prompt: true)])
case "ax_status":
    // Check the grant without prompting (for the app to poll until the user has allowed it).
    emit(["ok": true, "trusted": accessibilityTrusted(prompt: false)])
case "screen_prompt":
    // Ask macOS for Screen Recording permission without capturing a screenshot.
    emit(["ok": true, "trusted": screenRecordingTrusted(prompt: true)])
case "screen_status":
    // Check the Screen Recording grant without prompting.
    emit(["ok": true, "trusted": screenRecordingTrusted(prompt: false)])
default:
    emit(["ok": false, "error": "unknown command: \(cmd)"])
}
