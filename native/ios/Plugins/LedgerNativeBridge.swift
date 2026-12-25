@preconcurrency import Capacitor
import LocalAuthentication
import UIKit
import Vision
import WebKit
import WidgetKit

@objc(LedgerNativeBridge)
public final class LedgerNativeBridge: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LedgerNativeBridge"
    public let jsName = "LedgerWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        "syncWidgetBundle", "authenticateBiometric", "scanBarcode", "openWidgetSettings", "saveFile", "printPage", "setAppearance", "haptic", "consumePendingShare"
    ].compactMap { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    private let exports = LedgerExportWriter()

    public override func load() {
        super.load()
        DispatchQueue.main.async { [bridge] in
            let defaults = UserDefaults.standard
            Self.applyAppearance(bridge, mode: defaults.string(forKey: "ledger_appearance_mode") ?? "system",
                                 dark: defaults.bool(forKey: "ledger_appearance_dark"),
                                 theme: defaults.string(forKey: "ledger_appearance_theme") ?? "stone")
        }
    }

    @objc func haptic(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            switch call.getString("style") ?? "light" {
            case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
            case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
            default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
            }
            call.resolve()
        }
    }

    @objc func setAppearance(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [bridge] in
            let dark = call.getBool("dark") ?? false
            let mode = call.getString("mode") ?? (dark ? "dark" : "light")
            let theme = call.getString("theme") ?? "stone"
            let defaults = UserDefaults.standard
            defaults.set(mode, forKey: "ledger_appearance_mode")
            defaults.set(dark, forKey: "ledger_appearance_dark")
            defaults.set(theme, forKey: "ledger_appearance_theme")
            Self.applyAppearance(bridge, mode: mode, dark: dark, theme: theme)
            call.resolve()
        }
    }

    @MainActor private static func applyAppearance(_ bridge: CAPBridgeProtocol?, mode: String, dark: Bool, theme: String) {
        let style: UIUserInterfaceStyle = mode == "system" ? .unspecified : (dark ? .dark : .light)
        let lightColor = UIColor(red: 245/255, green: 246/255, blue: 248/255, alpha: 1)
        let darkColor = UIColor(red: 12/255, green: 15/255, blue: 20/255, alpha: 1)
        let background = mode == "system" ? UIColor { traits in
            traits.userInterfaceStyle == .dark ? darkColor : lightColor
        } : (dark ? darkColor : lightColor)
        let controller = bridge?.viewController
        let window = controller?.view.window
        window?.overrideUserInterfaceStyle = style
        controller?.overrideUserInterfaceStyle = style
        window?.backgroundColor = background
        controller?.view.backgroundColor = background
        bridge?.webView?.backgroundColor = background
        bridge?.webView?.scrollView.backgroundColor = background
    }

    @objc func saveFile(_ call: CAPPluginCall) {
        Task { @MainActor [exports, bridge] in
            do {
                // NSNumber would otherwise let 0/1 and false/true be used interchangeably.
                for key in ["index", "final", "abort"] where call.getValue(key) != nil {
                    guard let number = call.getValue(key) as? NSNumber,
                          (CFGetTypeID(number) == CFBooleanGetTypeID()) == (key != "index") else {
                        throw CocoaError(.fileReadCorruptFile)
                    }
                }
                let part = try call.decode(LedgerExportPart.self)
                switch try await exports.receive(part) {
                case .pending:
                    call.resolve(["status": "pending"])
                case .busy:
                    call.reject("请等待当前文件导出完成")
                case .save(let file):
                    LedgerExportDialogs.shared.save(file, from: bridge?.viewController, call: call)
                case .abort(let id):
                    LedgerExportDialogs.shared.abort(id, call: call)
                }
            } catch {
                await exports.discard(call.getString("id"))
                call.reject("无法准备导出文件，请检查文件内容和可用空间后重试")
            }
        }
    }

    @objc func printPage(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [bridge] in
            LedgerExportDialogs.shared.printPage(from: bridge?.viewController, webView: bridge?.webView, call: call)
        }
    }

    @objc func syncWidgetBundle(_ call: CAPPluginCall) {
        guard let url = LedgerSnapshot.url else {
            return call.reject("缺少 json 或 App Group")
        }
        do {
            let data: Data
            if let json = call.getString("json") { data = Data(json.utf8) }
            else if let bundle = call.getObject("bundle") {
                data = try JSONSerialization.data(withJSONObject: bundle)
            } else { return call.reject("缺少快照") }
            try LedgerSnapshot.sync(data, to: url)
            WidgetCenter.shared.reloadAllTimelines()
            call.resolve()
        } catch { call.reject("无法同步小组件", nil, error) }
    }

    @objc func authenticateBiometric(_ call: CAPPluginCall) {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else {
            return call.reject("生物识别不可用")
        }
        context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: "解锁 sky账本") { ok, _ in
            call.resolve(["authenticated": ok])
        }
    }

    // Supply a single JPEG frame as raw base64 from the camera or photo picker.
    @objc func scanBarcode(_ call: CAPPluginCall) {
        guard let input = call.getString("imageBase64"), let data = Data(base64Encoded: input) else {
            return call.reject("缺少图片帧")
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let request = VNDetectBarcodesRequest()
            do {
                try VNImageRequestHandler(data: data, options: [:]).perform([request])
                guard let code = request.results?.first?.payloadStringValue else { return call.reject("未识别条码") }
                call.resolve(["code": code])
            } catch { call.reject("扫码失败", nil, error) }
        }
    }

    @objc func consumePendingShare(_ call: CAPPluginCall) {
        guard let payload = SharePayloadStore.consume() else {
            return call.resolve(["text": "", "created_at": ""])
        }
        call.resolve(["text": payload.text, "created_at": payload.created_at])
    }

    @objc func openWidgetSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) { opened in
                call.resolve(["opened": opened])
            }
        }
    }
}
