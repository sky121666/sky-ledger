import Foundation

@main @MainActor enum ExportDialogsTest {
    static let dialogs = LedgerExportDialogs.shared
    static let writer = LedgerExportWriter()
    static let id = String(repeating: "a", count: 32)
    static let part = LedgerExportPart(name: "sky-ledger.json", mimeType: "application/json",
        base64: "e30=", id: nil, index: nil, final: nil, abort: nil)

    static func check(_ condition: Bool, _ message: String) {
        if !condition { print("FAIL: \(message)"); exit(1) }
    }

    // Do not retain the file here. Only the dialog should own it after this returns.
    static func start(_ request: LedgerExportPart = part) async throws
        -> (UIViewController, UIDocumentPickerViewController, CAPPluginCall) {
        let host = UIViewController(), call = CAPPluginCall()
        host.window = UIViewController()
        guard case .save(let file) = try await writer.receive(request) else {
            fatalError("writer did not accept a new export")
        }
        dialogs.save(file, from: host, call: call)
        return (host, host.pending!, call)
    }

    static func main() async throws {
        try await unavailableHost()
        try await save()
        try await cancelAndRetry()
        try await refusedAndRetry()
        try await abort()
        printPage()
    }

    static func unavailableHost() async throws {
        let call = CAPPluginCall()
        guard case .save(let file) = try await writer.receive(part) else { fatalError("writer busy") }
        dialogs.save(file, from: UIViewController(), call: call)
        check(call.results == ["rejected"], "detached host must reject without waiting for UIKit")
        print("PASS detached host")
    }

    static func save() async throws {
        let (host, picker, call) = try await start()
        check(call.results.isEmpty && exists(picker),
              "before presentation: results=\(call.results), file exists=\(exists(picker))")
        await Task.yield()
        host.attach()
        check(call.results.isEmpty && (try? Data(contentsOf: picker.url)) == Data("{}".utf8),
              "picker must be able to copy the source")
        guard case .busy = try await writer.receive(part) else { fatalError("picker lost file ownership") }
        call.onResult = { check(exists(picker), "deleted before delegate returned its result") }
        dialogs.documentPicker(picker, didPickDocumentsAt: [picker.url])
        dialogs.documentPickerWasCancelled(picker)
        check(call.results == ["saved"] && !exists(picker), "success must release the file exactly once")
        print("PASS delayed presentation and successful copy")
    }

    static func cancelAndRetry() async throws {
        let (host, picker, call) = try await start()
        host.attach()
        dialogs.documentPickerWasCancelled(picker)
        check(call.results == ["cancelled"] && !exists(picker), "cancel button")

        let (nextHost, next, nextCall) = try await start()
        nextHost.attach()
        dialogs.documentPicker(picker, didPickDocumentsAt: [picker.url])
        check(nextCall.results.isEmpty && exists(next), "stale delegate must not close a new export")
        dialogs.presentationControllerDidDismiss(next.presentationController!)
        dialogs.documentPickerWasCancelled(next)
        check(nextCall.results == ["cancelled"] && !exists(next), "interactive dismissal")

        let (lastHost, empty, failed) = try await start()
        lastHost.attach()
        dialogs.documentPicker(empty, didPickDocumentsAt: [])
        check(failed.results == ["rejected"] && !exists(empty), "empty result must not count as a save")
        print("PASS cancel button, swipe, stale delegate and empty result")
    }

    static func refusedAndRetry() async throws {
        let (host, picker, call) = try await start()
        host.didPresent = nil // UIKit discards the presentation request without invoking completion.
        await waitForResult(call)
        dialogs.documentPickerWasCancelled(picker)
        check(call.results == ["rejected"] && !exists(picker), "ignored presentation")

        let (retryHost, retry, retryCall) = try await start()
        dialogs.documentPickerWasCancelled(retry)
        retryHost.attach()
        check(retryCall.results == ["cancelled"] && !exists(retry), "completion after early cancellation")

        let (shownHost, shown, shownCall) = try await start()
        shownHost.didPresent = nil
        shownHost.attach()
        await Task.yield()
        check(shownCall.results.isEmpty && exists(shown), "attached picker lost its completion")
        dialogs.documentPickerWasCancelled(shown)
        check(shownCall.results == ["cancelled"] && !exists(shown), "attached picker cancellation")
        print("PASS presentation refused, out-of-order callbacks and attached picker without completion")
    }

    static func abort() async throws {
        let first = LedgerExportPart(name: part.name, mimeType: part.mimeType, base64: "ew==",
                                    id: id, index: 0, final: false, abort: nil)
        let last = LedgerExportPart(name: part.name, mimeType: part.mimeType, base64: "fQ==",
                                   id: id, index: 1, final: true, abort: nil)
        guard case .pending = try await writer.receive(first) else { fatalError("missing pending") }
        let (host, picker, call) = try await start(last)
        let abort = CAPPluginCall(), duplicate = CAPPluginCall(), unrelated = CAPPluginCall()
        dialogs.abort(String(repeating: "b", count: 32), call: unrelated)
        check(unrelated.results == ["cancelled"] && call.results.isEmpty, "wrong abort id")
        dialogs.abort(id, call: abort)
        dialogs.abort(id, call: duplicate)
        check(abort.results.isEmpty && call.results.isEmpty && exists(picker), "abort during presentation")
        host.attach()
        check((try? Data(contentsOf: picker.url)) == Data("{}".utf8) && picker.isBeingDismissed,
              "premature cleanup of a multi-part file")
        picker.didDismiss?()
        dialogs.documentPickerWasCancelled(picker)
        check(call.results == ["cancelled"] && abort.results == ["cancelled"] &&
              duplicate.results == ["cancelled"] && !exists(picker), "abort must settle all calls once")

        guard case .pending = try await writer.receive(first) else { fatalError("writer still busy") }
        let (nextHost, next, nextCall) = try await start(last)
        nextHost.attach()
        let nextAbort = CAPPluginCall()
        dialogs.abort(id, call: nextAbort)
        next.didDismiss = nil
        await waitForResult(nextAbort)
        check(nextCall.results == ["cancelled"] && nextAbort.results == ["cancelled"] && !exists(next),
              "ignored dismissal must not leave the writer busy")
        print("PASS multi-part abort, duplicate abort, ignored dismissal and retry")
        try await save()
    }

    static func waitForResult(_ call: CAPPluginCall) async {
        for _ in 0..<100 where call.results.isEmpty { await Task.yield() }
        check(!call.results.isEmpty, "dropped UIKit callback left a promise pending")
    }

    static func printPage() {
        let controller = UIPrintInteractionController.shared
        let host = UIViewController(), web = WKWebView()
        host.window = UIViewController()
        web.window = host.window
        let failed = CAPPluginCall()
        controller.accepted = false
        dialogs.printPage(from: host, webView: web, call: failed)
        let stale = controller.complete
        check(failed.results == ["rejected"] && controller.printFormatter == nil, "print refused")
        controller.accepted = true
        let printed = CAPPluginCall()
        dialogs.printPage(from: host, webView: web, call: printed)
        stale?(controller, true, nil)
        check(printed.results.isEmpty && controller.printFormatter != nil, "late print callback")
        controller.complete?(controller, true, nil)
        controller.complete?(controller, false, nil)
        check(printed.results == ["presented"] && controller.printFormatter == nil, "print completion")
        UIDevice.current.userInterfaceIdiom = .pad
        let cancelled = CAPPluginCall()
        dialogs.printPage(from: host, webView: web, call: cancelled)
        controller.complete?(controller, false, CocoaError(.userCancelled))
        check(cancelled.results == ["cancelled"], "print cancelled")
        print("PASS print rejection, late callbacks, completion and cancellation")
    }

    static func exists(_ picker: UIDocumentPickerViewController) -> Bool {
        FileManager.default.fileExists(atPath: picker.url.path)
    }
}
