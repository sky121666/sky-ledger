import CoreGraphics
import Foundation

@MainActor final class CAPPluginCall {
    var results = [String]()
    var onResult: (() -> Void)?
    func getString(_ key: String) -> String? { "report.pdf" }
    func resolve(_ data: [String: String]) { results.append(data["status"]!); onResult?() }
    func reject(_ message: String) { results.append("rejected"); onResult?() }
}

@MainActor class UIViewController {
    enum Style { case formSheet }
    enum State { case foregroundActive }
    var viewIfLoaded: UIViewController? { self }
    var window: UIViewController?
    var windowScene: UIViewController? { self }
    var activationState: State = .foregroundActive
    var isBeingPresented = false, isBeingDismissed = false
    weak var presentingViewController: UIViewController?
    var presentedViewController: UIViewController?
    var pending: UIDocumentPickerViewController?
    var didPresent: (() -> Void)?
    var didDismiss: (() -> Void)?

    // The presenter is still nil on return, as with a cold document service.
    func present(_ picker: UIDocumentPickerViewController, animated: Bool, completion: (() -> Void)? = nil) {
        pending = picker
        didPresent = completion
    }

    func attach() {
        presentedViewController = pending
        pending?.presentingViewController = self
        pending?.window = window
        pending = nil
        didPresent?()
        didPresent = nil
    }

    func dismiss(animated: Bool, completion: (() -> Void)? = nil) {
        isBeingDismissed = true
        didDismiss = completion
    }
}

protocol UIDocumentPickerDelegate: AnyObject {}
protocol UIAdaptivePresentationControllerDelegate: AnyObject {}
@MainActor final class UIPresentationController {
    unowned let presentedViewController: UIViewController
    weak var delegate: UIAdaptivePresentationControllerDelegate?
    init(_ picker: UIViewController) { presentedViewController = picker }
}
@MainActor final class UIDocumentPickerViewController: UIViewController {
    weak var delegate: UIDocumentPickerDelegate?
    var shouldShowFileExtensions = false
    var modalPresentationStyle: Style = .formSheet
    lazy var presentationController: UIPresentationController? = UIPresentationController(self)
    let url: URL
    init(forExporting urls: [URL], asCopy: Bool) { url = urls[0] }
}

protocol UIPrintInteractionControllerDelegate: AnyObject {}
@MainActor final class WKWebView: UIViewController {
    var bounds = CGRect.zero
    func viewPrintFormatter() -> String { "page" }
}
@MainActor final class UIDevice {
    enum Idiom { case phone, pad }
    static let current = UIDevice()
    var userInterfaceIdiom: Idiom = .phone
}
final class UIPrintInfo {
    enum Output { case general }
    var jobName = ""
    var outputType: Output = .general
    init(dictionary: [String: Any]?) {}
}
@MainActor final class UIPrintInteractionController {
    typealias CompletionHandler = (UIPrintInteractionController, Bool, Error?) -> Void
    static let shared = UIPrintInteractionController()
    static let isPrintingAvailable = true
    var printInfo: UIPrintInfo?
    var printFormatter: String?
    weak var delegate: UIPrintInteractionControllerDelegate?
    var accepted = true
    var complete: CompletionHandler?
    func present(from: CGRect = .zero, in view: WKWebView? = nil, animated: Bool,
                 completionHandler: @escaping CompletionHandler) -> Bool {
        complete = completionHandler
        return accepted
    }
}
