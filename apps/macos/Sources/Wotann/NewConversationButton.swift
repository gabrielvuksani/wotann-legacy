import SwiftUI

extension Notification.Name {
    // Posted by the title-bar New conversation button; RootView turns it into a new chat. The button
    // lives in a title-bar accessory (AppKit) and so cannot reach the SwiftUI AppModel directly, so it
    // asks through this notification.
    static let wotannNewConversation = Notification.Name("wotannNewConversation")
}

// The New conversation button. It is hosted in the window's TRAILING title-bar accessory (see
// AppDelegate.configure), not in the SwiftUI toolbar. The toolbar kept throwing this item to the left
// whenever SwiftUI re-resolved its placement (a detail swap, a fullscreen transition); a title-bar
// accessory is pinned top-right by the window server and never moves. It is also a plain hosted view,
// so there is no toolbar item bezel behind it (the light halo the toolbar drew). Solid ink, matching
// DESIGN-LOCKED's newbtn; icon and label share one optical center.
struct NewConversationButton: View {
    @State private var hover = false
    private let chrome = AppChrome.shared

    var body: some View {
        // Hidden until signed in, so the title bar stays clean during the onboarding wizard - there is no
        // conversation to start before sign-in, and the button was inert there. AppChrome flips to true
        // when auth.status reports a ready provider.
        if chrome.signedIn {
            button
        }
    }

    private var button: some View {
        Button {
            NotificationCenter.default.post(name: .wotannNewConversation, object: nil)
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "square.and.pencil")
                Text("New conversation").fontWeight(.medium)
            }
            .font(.system(size: 13))
            .foregroundStyle(Theme.onInk)
            .padding(.horizontal, 13)
            .padding(.vertical, 8.5)
            .background(Theme.ink.opacity(hover ? 0.88 : 1), in: RoundedRectangle(cornerRadius: 9))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.trailing, 12)
        .onHover { isOn in withAnimation(.easeOut(duration: 0.12)) { hover = isOn } }
        .help("New conversation")
    }
}
