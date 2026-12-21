import Capacitor
import LocalAuthentication
import UIKit
import Vision
import WidgetKit

@objc(LedgerNativeBridge)
public final class LedgerNativeBridge: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LedgerNativeBridge"
    public let jsName = "LedgerWidget"
    public let pluginMethods: [CAPPluginMethod] = ["syncWidgetBundle", "authenticateBiometric", "scanBarcode", "openWidgetSettings"]
        .compactMap { CAPPluginMethod(name: $0, returnType: CAPPluginReturnPromise) }

    @objc func syncWidgetBundle(_ call: CAPPluginCall) {
        guard let url = LedgerSnapshot.url else {
            return call.reject("缺少 json 或 App Group")
        }
        do {
            if call.getString("json") == "" {
                if FileManager.default.fileExists(atPath: url.path) { try FileManager.default.removeItem(at: url) }
            } else {
                let data: Data
                if let json = call.getString("json") { data = Data(json.utf8) }
                else if let bundle = call.getObject("bundle") {
                    data = try JSONSerialization.data(withJSONObject: bundle)
                } else { return call.reject("缺少快照") }
                let snapshot = try JSONDecoder().decode(LedgerSnapshot.self, from: data)
                try JSONEncoder().encode(snapshot).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            }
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

    @objc func openWidgetSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UIApplication.shared.open(URL(string: UIApplication.openSettingsURLString)!) { opened in
                call.resolve(["opened": opened])
            }
        }
    }
}
