import AppKit
import SafariServices

let extensionID = "com.michaelc6.oldstudio.extension"

@main
final class AppDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow!

    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        app.run()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 460, height: 300),
                          styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Old Studio Analytics"
        window.center()

        let icon = NSImageView(image: NSApp.applicationIconImage)
        icon.imageScaling = .scaleProportionallyUpOrDown
        icon.widthAnchor.constraint(equalToConstant: 72).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 72).isActive = true

        let title = NSTextField(labelWithString: "Old Studio Analytics")
        title.font = .boldSystemFont(ofSize: 20)

        let body = NSTextField(wrappingLabelWithString:
            "To turn it on, open Safari Settings → Extensions and tick “Old Studio Analytics”. " +
            "Then allow it on studio.youtube.com and reload YouTube Studio.\n\n" +
            "If it isn’t listed, first enable Safari Settings → Developer → “Allow unsigned extensions”.")
        body.alignment = .center
        body.preferredMaxLayoutWidth = 400

        let open = NSButton(title: "Open Safari Extension Settings", target: self, action: #selector(openSettings))
        open.keyEquivalent = "\r"
        let quit = NSButton(title: "Quit", target: NSApp, action: #selector(NSApplication.terminate(_:)))

        let buttons = NSStackView(views: [quit, open])
        let stack = NSStackView(views: [icon, title, body, buttons])
        stack.orientation = .vertical
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 20, left: 24, bottom: 20, right: 24)
        window.contentView = stack
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    @objc func openSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionID) { error in
            if let error { NSLog("Old Studio Analytics: \(error.localizedDescription)") }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
