import UIKit
import UniformTypeIdentifiers

@MainActor
final class ShareViewController: UIViewController {
    private static let aiQuickEntryURL = URL(string: "skyledger://ai-quick-entry")!

    private let statusLabel = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private let closeButton = UIButton(type: .system)
    private var started = false

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground

        spinner.startAnimating()
        statusLabel.text = "正在打开 sky账本…"
        statusLabel.textColor = .secondaryLabel
        statusLabel.font = .preferredFont(forTextStyle: .subheadline)
        statusLabel.textAlignment = .center
        statusLabel.numberOfLines = 0

        closeButton.setTitle("完成", for: .normal)
        closeButton.isHidden = true
        closeButton.addTarget(self, action: #selector(handleClose), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [spinner, statusLabel, closeButton])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: view.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: view.trailingAnchor, constant: -24),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !started else { return }
        started = true
        Task { await processShare() }
    }

    private func processShare() async {
        let extracted = await extractSharedText()
        guard let text = extracted, !SharePayloadStore.sanitize(text).isEmpty else {
            showError("未找到可识别的文字或链接")
            return
        }
        do {
            guard try SharePayloadStore.save(text) != nil else {
                showError("未找到可识别的文字或链接")
                return
            }
            _ = await openHostApp(Self.aiQuickEntryURL)
            extensionContext?.completeRequest(returningItems: nil, completionHandler: nil)
        } catch {
            showError("无法保存分享内容，请检查 App Group 配置")
        }
    }

    private func showError(_ message: String) {
        spinner.stopAnimating()
        spinner.isHidden = true
        statusLabel.text = message
        closeButton.isHidden = false
    }

    @objc private func handleClose() {
        extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    private func extractSharedText() async -> String? {
        guard let items = extensionContext?.inputItems as? [NSExtensionItem] else { return nil }
        var texts: [String] = []
        var urls: [String] = []
        let plainType = UTType.plainText.identifier
        let urlType = UTType.url.identifier

        for item in items {
            for provider in item.attachments ?? [] {
                if provider.hasItemConformingToTypeIdentifier(plainType),
                   let value = await loadString(provider: provider, typeIdentifier: plainType) {
                    texts.append(value)
                } else if provider.hasItemConformingToTypeIdentifier(urlType),
                          let value = await loadString(provider: provider, typeIdentifier: urlType) {
                    urls.append(value)
                }
            }
        }

        var parts = texts
        for link in urls where !parts.contains(where: { $0.contains(link) }) {
            parts.append(link)
        }
        let combined = parts.joined(separator: "\n")
        return combined.isEmpty ? nil : combined
    }

    private func loadString(provider: NSItemProvider, typeIdentifier: String) async -> String? {
        await withCheckedContinuation { continuation in
            provider.loadItem(forTypeIdentifier: typeIdentifier, options: nil) { item, _ in
                if let text = item as? String {
                    continuation.resume(returning: text)
                } else if let url = item as? URL {
                    continuation.resume(returning: url.absoluteString)
                } else if let data = item as? Data, let text = String(data: data, encoding: .utf8) {
                    continuation.resume(returning: text)
                } else {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    private func openHostApp(_ url: URL) async -> Bool {
        var responder: UIResponder? = self
        let openSelector = NSSelectorFromString("openURL:")
        while let current = responder {
            if let application = current as? UIApplication {
                return await withCheckedContinuation { continuation in
                    application.open(url, options: [:]) { success in
                        continuation.resume(returning: success)
                    }
                }
            }
            if current.responds(to: openSelector) {
                _ = current.perform(openSelector, with: url)
                return true
            }
            responder = current.next
        }
        return false
    }
}
