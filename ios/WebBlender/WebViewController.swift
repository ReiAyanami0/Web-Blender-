import LocalServer
import UIKit
import WebKit

/// Shows the bundled site, served by `LocalServer` from inside the app.
final class WebViewController: UIViewController {
    /// A fixed port keeps a fixed origin, and with it the files Blender stored in the page.
    private static let ports: [UInt16] = [8723, 8724, 8725, 8726, 0]
    private static let background = UIColor(named: "LaunchBackground") ?? .black

    private let server: LocalServer?
    private let selfTest = ProcessInfo.processInfo.arguments.contains("-WebBlenderSelfTest")
    private var webView: WKWebView!
    private var saves: [ObjectIdentifier: URL] = [:]
    private var reconnects = 0

    init() {
        server = Bundle.main.url(forResource: "site", withExtension: nil).map { LocalServer(root: $0) }
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    // Swipes from the screen edges go to Blender first.
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    override func loadView() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        let scripts = configuration.userContentController
        // Tells the page it runs in the app, which has nothing to download.
        scripts.addUserScript(WKUserScript(source: "window.webBlenderApp = 'ios';", injectionTime: .atDocumentStart, forMainFrameOnly: true))
        if selfTest {
            scripts.addUserScript(WKUserScript(source: SelfTest.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            scripts.add(SelfTest(), name: SelfTest.handlerName)
        }

        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = Self.background
        webView.allowsBackForwardNavigationGestures = false
        webView.allowsLinkPreview = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.isInspectable = true

        // Blender's menus stay clear of the notch, the Dynamic Island and the home indicator.
        let root = UIView()
        root.backgroundColor = Self.background
        webView.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(webView)
        let safe = root.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            webView.topAnchor.constraint(equalTo: safe.topAnchor),
            webView.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
        ])
        view = root
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        open()
    }

    /// Back from the background: iOS may have taken the server's socket, or ended the page.
    func comeBack() {
        guard let server, isViewLoaded else { return }
        let before = server.port
        guard let port = try? server.start(ports: (before == 0 ? [] : [before]) + Self.ports) else { return open() }
        if port != before || webView.url == nil { open() }
    }

    private func open() {
        guard let server else { return show("The app is damaged: Blender's files are missing. Install it again.") }
        do {
            let port = try server.start(ports: Self.ports)
            webView.load(URLRequest(url: URL(string: "http://127.0.0.1:\(port)/index.html")!))
        } catch {
            show("Blender could not start (\(error)). Close the app and open it again.")
        }
    }

    /// A problem that leaves nothing to show: it takes the page's place.
    private func show(_ problem: String) {
        let text = problem.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
        webView.loadHTMLString(
            """
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <body style="background:#1c1c1c;color:#ddd;font:17px -apple-system,sans-serif;padding:2em">
            <p>\(text)</p>
            """,
            baseURL: nil
        )
    }

    private func isOwn(_ url: URL) -> Bool {
        guard let server else { return false }
        return url.host == "127.0.0.1" && url.port == Int(server.port)
    }

    private func say(_ message: String) {
        let alert = UIAlertController(title: "Web Blender", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default))
        present(alert, else: {})
    }

    private func present(_ alert: UIAlertController, else fallback: @escaping () -> Void) {
        guard presentedViewController == nil, view.window != nil else { return fallback() }
        present(alert, animated: true)
    }
}

// MARK: - Navigation

extension WebViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if action.shouldPerformDownload { return decisionHandler(.download) }
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        switch url.scheme?.lowercased() ?? "" {
        case "about", "blob", "data":
            decisionHandler(.allow)
        case "http" where isOwn(url):
            decisionHandler(.allow)
        default:
            // Links to the web (the manual, the source code…) open in Safari.
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated || action.targetFrame == nil {
                UIApplication.shared.open(url)
            }
        }
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor response: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // iOS ended the page, usually for want of memory: start again. The page then says
        // how far the last try went (see web-bootstrap.js).
        open()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        reconnects = 0
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let code = (error as NSError).code
        guard code == NSURLErrorCannotConnectToHost || code == NSURLErrorNetworkConnectionLost else { return }
        // The server no longer answers: start it again, a few times at most.
        reconnects += 1
        guard reconnects <= 3 else { return show("Blender's local server does not answer. Close the app and open it again.") }
        server?.stop()
        open()
    }
}

// MARK: - Saving files

extension WebViewController: WKDownloadDelegate {
    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("Saves/\(UUID().uuidString)", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            return completionHandler(nil)
        }
        let name = suggestedFilename.isEmpty ? "untitled.blend" : suggestedFilename
        let file = folder.appendingPathComponent(name)
        saves[ObjectIdentifier(download)] = file
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let file = saves.removeValue(forKey: ObjectIdentifier(download)) else { return }
        // The person picks where the file goes: On My iPhone, iCloud Drive…
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        picker.delegate = self
        picker.modalPresentationStyle = .formSheet
        present(picker, animated: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = saves.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        say("The file could not be saved: \(error.localizedDescription)")
    }
}

extension WebViewController: UIDocumentPickerDelegate {
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        clearSaves()
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        clearSaves()
    }

    private func clearSaves() {
        guard saves.isEmpty else { return }
        try? FileManager.default.removeItem(at: FileManager.default.temporaryDirectory.appendingPathComponent("Saves"))
    }
}

// MARK: - Dialogs and new windows

extension WebViewController: WKUIDelegate {
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = action.request.url {
            if isOwn(url) { webView.load(action.request) } else { UIApplication.shared.open(url) }
        }
        return nil
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping () -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(alert, else: completionHandler)
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (Bool) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, else: { completionHandler(false) })
    }

    func webView(
        _ webView: WKWebView,
        runJavaScriptTextInputPanelWithPrompt prompt: String,
        defaultText: String?,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping (String?) -> Void
    ) {
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text)
        })
        present(alert, else: { completionHandler(nil) })
    }
}

// MARK: - Self-test

/// With the `-WebBlenderSelfTest` launch argument (see ios/simulator-check.sh), the page's
/// console and a status line every 5 seconds go to the app's standard error.
private final class SelfTest: NSObject, WKScriptMessageHandler {
    static let handlerName = "webBlenderLog"

    static let script = """
    (function () {
      try { sessionStorage.setItem('web-blender:phone-ok', '1'); } catch (e) {}
      var handler = window.webkit.messageHandlers.webBlenderLog;
      function text(value) {
        if (typeof value === 'string') return value;
        try { return JSON.stringify(value); } catch (e) { return String(value); }
      }
      function send(kind, values) {
        try { handler.postMessage(kind + ': ' + Array.prototype.map.call(values, text).join(' ').slice(0, 600)); } catch (e) {}
      }
      ['log', 'info', 'warn', 'error'].forEach(function (kind) {
        var original = console[kind];
        console[kind] = function () { send(kind, arguments); return original.apply(console, arguments); };
      });
      window.addEventListener('error', function (e) { send('uncaught', [e.message + ' at ' + e.filename + ':' + e.lineno]); });
      window.addEventListener('unhandledrejection', function (e) { send('rejection', [String(e.reason)]); });
      function status() {
        var checks = Array.prototype.map.call(document.querySelectorAll('[id^="check-"]'), function (el) {
          return el.id.slice(6) + '=' + el.getAttribute('data-state') + '(' + el.textContent.trim() + ')';
        });
        var splash = document.getElementById('splash');
        var line = document.getElementById('splash-status');
        send('status', [
          'isolated=' + !!self.crossOriginIsolated,
          'secure=' + !!self.isSecureContext,
          'gpu=' + !!navigator.gpu,
          'opfs=' + !!(navigator.storage && navigator.storage.getDirectory),
          'drawn=' + !!(splash && splash.classList.contains('done')),
          'checks=' + checks.join(','),
          'line=' + (line ? line.textContent.trim() : ''),
          'title=' + document.title,
        ]);
      }
      setInterval(status, 5000);
      window.addEventListener('load', status);
    })();
    """

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        fputs("[web-blender] \(message.body)\n", stderr)
    }
}
