import Capacitor
import UIKit
import WebKit

// UIKit can ignore a presentation or dismissal without invoking its completion.
// As long as UIKit holds the completion the transition can still start, even
// when presentingViewController is nil. A dropped completion ends that wait.
@MainActor
private final class PickerTransition {
    private var callback: (@MainActor @Sendable (Bool) -> Void)?

    init(_ callback: @escaping @MainActor @Sendable (Bool) -> Void) {
        self.callback = callback
    }

    func complete() {
        let notify = callback
        callback = nil
        notify?(true)
    }

    deinit {
        if let callback { Task { @MainActor in callback(false) } }
    }
}

@MainActor
final class LedgerExportDialogs: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate,
    UIPrintInteractionControllerDelegate {
    static let shared = LedgerExportDialogs()
    private struct Save {
        let picker: UIDocumentPickerViewController
        let file: LedgerExportFile
        let call: CAPPluginCall
        var presented = false
        var aborts: [CAPPluginCall] = []
    }

    private var saving: Save?
    private var printing: CAPPluginCall?
    private weak var printHost: UIViewController?

    private func canPresent(_ host: UIViewController) -> Bool {
        saving == nil && printing == nil && host.presentedViewController == nil
            && !host.isBeingDismissed && !host.isBeingPresented
            && host.viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive
    }

    func save(_ file: LedgerExportFile, from host: UIViewController?, call: CAPPluginCall) {
        guard let host, canPresent(host) else { return call.reject("当前无法打开文件选择器，请稍后重试") }
        let picker = UIDocumentPickerViewController(forExporting: [file.url], asCopy: true)
        picker.delegate = self
        picker.shouldShowFileExtensions = true
        picker.modalPresentationStyle = .formSheet
        picker.presentationController?.delegate = self
        saving = Save(picker: picker, file: file, call: call)
        let transition = PickerTransition { [weak self, weak picker] completed in
            guard let self, let picker, self.saving?.picker === picker else { return }
            guard completed || picker.presentingViewController != nil || picker.viewIfLoaded?.window != nil
                    || picker.isBeingPresented else {
                self.finish(picker, status: self.saving?.aborts.isEmpty == false ? "cancelled" : nil)
                return
            }
            picker.presentationController?.delegate = self
            self.saving?.presented = true
            if self.saving?.aborts.isEmpty == false { self.dismiss(picker) }
        }
        host.present(picker, animated: true, completion: transition.complete)
    }

    func abort(_ id: String, call: CAPPluginCall) {
        guard saving?.file.id == id else { return call.resolve(["status": "cancelled"]) }
        saving?.aborts.append(call)
        if let saving, saving.presented && saving.aborts.count == 1 { dismiss(saving.picker) }
    }

    private func dismiss(_ picker: UIDocumentPickerViewController) {
        let transition = PickerTransition { [weak self, weak picker] _ in
            if let picker { self?.finish(picker, status: "cancelled") }
        }
        picker.dismiss(animated: false, completion: transition.complete)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        finish(controller, status: urls.isEmpty ? nil : "saved")
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        finish(controller, status: "cancelled")
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        if let picker = presentationController.presentedViewController as? UIDocumentPickerViewController {
            finish(picker, status: "cancelled")
        }
    }

    private func finish(_ picker: UIDocumentPickerViewController, status: String?) {
        guard let saving, saving.picker === picker else { return }
        self.saving = nil
        withExtendedLifetime(saving.file) {
            if let status { saving.call.resolve(["status": status]) }
            else { saving.call.reject("无法导出文件，请重试") }
        }
        for abort in saving.aborts { abort.resolve(["status": "cancelled"]) }
    }

    func printPage(from host: UIViewController?, webView: WKWebView?, call: CAPPluginCall) {
        guard let host, canPresent(host), let webView, webView.window != nil,
              let name = call.getString("name"), LedgerExportFile.validName(name),
              UIPrintInteractionController.isPrintingAvailable else {
            return call.reject("当前无法打开系统打印")
        }
        let controller = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = name
        info.outputType = .general
        controller.printInfo = info
        // Use the report's print stylesheet and let WebKit paginate the whole document.
        controller.printFormatter = webView.viewPrintFormatter()
        controller.delegate = self
        printing = call
        printHost = host
        let completion: UIPrintInteractionController.CompletionHandler = { [self] controller, completed, error in
            if let error {
                let cancelled = (error as? CocoaError)?.code == .userCancelled
                finishPrinting(controller, call: call, status: cancelled ? "cancelled" : nil)
            } else {
                finishPrinting(controller, call: call, status: completed ? "presented" : "cancelled")
            }
        }
        let presented: Bool
        if UIDevice.current.userInterfaceIdiom == .pad {
            let anchor = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            presented = controller.present(from: anchor, in: webView, animated: true, completionHandler: completion)
        } else {
            presented = controller.present(animated: true, completionHandler: completion)
        }
        if !presented { finishPrinting(controller, call: call, status: nil) }
    }

    func printInteractionControllerParentViewController(_ printInteractionController: UIPrintInteractionController)
        -> UIViewController? {
        printHost
    }

    private func finishPrinting(_ controller: UIPrintInteractionController, call: CAPPluginCall, status: String?) {
        guard printing === call else { return }
        printing = nil
        printHost = nil
        controller.delegate = nil
        controller.printFormatter = nil
        controller.printInfo = nil
        if let status { call.resolve(["status": status]) }
        else { call.reject("系统打印失败，请重试") }
    }
}
