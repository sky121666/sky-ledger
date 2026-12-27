import Foundation
import UIKit
import WebKit
import WidgetKit

final class SkyLedgerMobilePlugin: MyGoPlugin {
    private static let defaultAppGroupID = "group.com.skyapp.skyledger"
    private static var fallbackWindow: UIWindow?

    init() {
        DispatchQueue.main.async { Self.ensureWindowAttached() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { Self.ensureWindowAttached() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { Self.ensureWindowAttached() }
    }

    private static func ensureWindowAttached() {
        guard Host.shared.window == nil,
              let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            return
        }
        let w = UIWindow(windowScene: scene)
        w.rootViewController = Host.shared.root
        w.makeKeyAndVisible()
        Host.shared.window = w
        fallbackWindow = w
    }

    func call(_ method: String, _ args: [String: Any], _ reply: @escaping PluginReply) {
        switch method {
        case "appGroupContainerPath":
            let groupID = (args["groupId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let resolvedID = (groupID?.isEmpty == false) ? groupID! : Self.defaultAppGroupID
            guard let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: resolvedID) else {
                reply(.failure(PluginFailure("Unavailable", "App Group container unavailable: \(resolvedID)")))
                return
            }
            reply(.success(["path": url.path]))

        case "reloadWidgets":
            DispatchQueue.main.async {
                WidgetCenter.shared.reloadAllTimelines()
                reply(.success(["reloaded": true]))
            }

        case "printPage":
            let name = (args["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let jobName = (name?.isEmpty == false) ? name! : "sky账本"
            DispatchQueue.main.async {
                self.printActiveWebView(jobName: jobName, reply: reply)
            }

        case "safeArea":
            DispatchQueue.main.async {
                Self.ensureWindowAttached()
                let insets = PluginHost.window?.safeAreaInsets ?? .zero
                reply(.success([
                    "top": Int(ceil(insets.top)),
                    "right": Int(ceil(insets.right)),
                    "bottom": Int(ceil(insets.bottom)),
                    "left": Int(ceil(insets.left)),
                ]))
            }

        case "openExternalUrl":
            let raw = (args["url"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            guard let url = URL(string: raw),
                  let scheme = url.scheme?.lowercased(),
                  ["https", "itms-apps", "itms-beta"].contains(scheme),
                  let host = url.host, !host.isEmpty else {
                reply(.failure(PluginFailure("InvalidArgs", "unsupported external url scheme")))
                return
            }
            DispatchQueue.main.async {
                UIApplication.shared.open(url, options: [:]) { opened in
                    if opened {
                        reply(.success(["opened": true]))
                    } else {
                        reply(.failure(PluginFailure("OpenFailed", "failed to open url")))
                    }
                }
            }

        default:
            reply(.failure(PluginFailure("NoMethod", method)))
        }
    }

    private func printActiveWebView(jobName: String, reply: @escaping PluginReply) {
        guard UIPrintInteractionController.isPrintingAvailable else {
            reply(.failure(PluginFailure("Unavailable", "System printing is unavailable")))
            return
        }
        guard let window = PluginHost.window, let webView = Self.findWebView(in: window) else {
            reply(.failure(PluginFailure("Unavailable", "Active WKWebView not found")))
            return
        }
        let controller = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general
        info.jobName = jobName
        controller.printInfo = info
        controller.printFormatter = webView.viewPrintFormatter()
        controller.present(animated: true) { _, completed, error in
            if let error {
                reply(.failure(PluginFailure("PrintFailed", error.localizedDescription)))
                return
            }
            reply(.success(["status": completed ? "presented" : "cancelled"]))
        }
    }

    private static func findWebView(in view: UIView) -> WKWebView? {
        if let webView = view as? WKWebView {
            return webView
        }
        for child in view.subviews {
            if let found = findWebView(in: child) {
                return found
            }
        }
        return nil
    }
}
