import Darwin
import Foundation

/// Serves a folder over HTTP on 127.0.0.1, for the app's web view.
///
/// Blender's threads need `SharedArrayBuffer`, which a page only gets when it is
/// cross-origin isolated: served from a secure origin (http://localhost counts) with the
/// COOP and COEP headers. Every reply carries them, so the bundled site starts Blender
/// directly, without the service worker the web version needs.
///
/// One connection per request (`Connection: close`), GET and HEAD only, files streamed
/// in chunks. iOS takes back the sockets of a suspended app: the server then listens
/// again on the same port, so that the page keeps its origin and its stored files.
public final class LocalServer {
    public struct Header: Equatable {
        public let name: String
        public let value: String
    }

    public struct Reply: Equatable {
        public enum Body: Equatable {
            case empty
            case text(String)
            case file(URL)
        }

        public var status: Int
        public var reason: String
        public var headers: [Header]
        public var body: Body

        public func header(_ name: String) -> String? {
            headers.first { $0.name.caseInsensitiveCompare(name) == .orderedSame }?.value
        }
    }

    public struct Failure: Error, CustomStringConvertible {
        public let call: String
        public let code: Int32
        public var description: String { "\(call) failed: \(String(cString: strerror(code)))" }
    }

    /// The served folder, symbolic links resolved.
    public let root: URL

    private let lock = NSLock()
    private var listener: Int32 = -1
    private var boundPort: UInt16 = 0
    private var wanted = false
    private var running = false

    public init(root: URL) {
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
    }

    /// The port it listens on (0 before the first start).
    public var port: UInt16 { locked { boundPort } }

    public var isRunning: Bool { locked { running } }

    /// Listens on the first port of `ports` that is free (0: any port) and returns it.
    /// Does nothing more if it already runs.
    @discardableResult
    public func start(ports: [UInt16]) throws -> UInt16 {
        if let current = locked({ () -> UInt16? in running && wanted ? boundPort : nil }) { return current }
        stop()
        var lastError: Error = Failure(call: "start (no port to try)", code: EINVAL)
        for candidate in ports {
            do {
                let bound = try LocalServer.bindLoopback(port: candidate)
                locked {
                    listener = bound.fd
                    boundPort = bound.port
                    wanted = true
                    running = true
                }
                let thread = Thread { [self] in acceptLoop(bound.fd) }
                thread.name = "LocalServer"
                thread.qualityOfService = .userInitiated
                thread.start()
                return bound.port
            } catch {
                lastError = error
            }
        }
        throw lastError
    }

    /// Stops listening; returns once the port is free.
    public func stop() {
        locked { wanted = false }
        var waited = 0
        while locked({ running }) && waited < 300 {
            usleep(10_000)
            waited += 1
        }
    }

    /// Tests only: closes the listening socket behind the server's back, as iOS does
    /// with the sockets of a suspended app.
    func dropSocketForTesting() {
        let fd = locked { listener }
        if fd >= 0 { close(fd) }
    }

    private func locked<T>(_ body: () -> T) -> T {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    // MARK: - Sockets

    static func bindLoopback(port: UInt16) throws -> (fd: Int32, port: UInt16) {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw Failure(call: "socket", code: errno) }
        var one: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &one, socklen_t(MemoryLayout<Int32>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bound == 0 else {
            let code = errno
            close(fd)
            throw Failure(call: "bind to port \(port)", code: code)
        }
        guard listen(fd, 64) == 0 else {
            let code = errno
            close(fd)
            throw Failure(call: "listen", code: code)
        }
        var actual = sockaddr_in()
        var length = socklen_t(MemoryLayout<sockaddr_in>.size)
        _ = withUnsafeMutablePointer(to: &actual) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                getsockname(fd, $0, &length)
            }
        }
        return (fd, UInt16(bigEndian: actual.sin_port))
    }

    private func acceptLoop(_ first: Int32) {
        var fd = first
        var failures = 0
        while locked({ wanted }) {
            var entry = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            let ready = poll(&entry, 1, 250)
            if ready == 0 { continue }
            if ready < 0 && errno == EINTR { continue }
            if ready > 0 && entry.revents & Int16(POLLIN) != 0 {
                let client = accept(fd, nil, nil)
                if client >= 0 {
                    failures = 0
                    LocalServer.handle(client, root: root)
                    continue
                }
                let code = errno
                failures += 1
                if failures < 50 && [EINTR, EAGAIN, EWOULDBLOCK, ECONNABORTED].contains(code) { continue }
            }
            // The socket no longer works: listen again on the same port.
            if entry.revents & Int16(POLLNVAL) == 0 { close(fd) }
            guard let replacement = listenAgain() else {
                locked {
                    listener = -1
                    running = false
                }
                return
            }
            fd = replacement
            failures = 0
        }
        close(fd)
        locked {
            listener = -1
            running = false
        }
    }

    private func listenAgain() -> Int32? {
        let port = locked { boundPort }
        for _ in 0..<40 {
            guard locked({ wanted }) else { return nil }
            if let bound = try? LocalServer.bindLoopback(port: port) {
                locked { listener = bound.fd }
                return bound.fd
            }
            usleep(500_000)
        }
        return nil
    }

    private static func handle(_ client: Int32, root: URL) {
        var one: Int32 = 1
        setsockopt(client, SOL_SOCKET, SO_NOSIGPIPE, &one, socklen_t(MemoryLayout<Int32>.size))
        var timeout = timeval(tv_sec: 30, tv_usec: 0)
        setsockopt(client, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(client, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        DispatchQueue.global(qos: .userInitiated).async {
            Exchange(fd: client, root: root).run()
        }
    }

    // MARK: - Replies

    private static let isolation = [
        Header(name: "Cross-Origin-Opener-Policy", value: "same-origin"),
        Header(name: "Cross-Origin-Embedder-Policy", value: "require-corp"),
        Header(name: "Cross-Origin-Resource-Policy", value: "cross-origin"),
    ]

    private static let types = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "webmanifest": "application/manifest+json; charset=utf-8",
        "txt": "text/plain; charset=utf-8",
        "svg": "image/svg+xml",
        "png": "image/png",
        "wasm": "application/wasm",
        "zst": "application/zstd",
    ]

    /// The reply to a request for `target` (path and query), files taken from `root`.
    public static func reply(method: String, target: String, root: URL) -> Reply {
        guard method == "GET" || method == "HEAD" else {
            return text(405, "Method Not Allowed", "only GET and HEAD", extra: [Header(name: "Allow", value: "GET, HEAD")])
        }
        var path = Substring(target)
        if let cut = path.firstIndex(where: { $0 == "?" || $0 == "#" }) { path = path[..<cut] }
        guard path.hasPrefix("/"), let decoded = String(path).removingPercentEncoding else {
            return text(400, "Bad Request", "bad request")
        }
        var file = root
        for part in decoded.split(separator: "/") {
            if part == "." { continue }
            if part == ".." || part.contains("\0") { return text(403, "Forbidden", "forbidden") }
            file.appendPathComponent(String(part))
        }
        var isFolder: ObjCBool = false
        if FileManager.default.fileExists(atPath: file.path, isDirectory: &isFolder), isFolder.boolValue {
            file.appendPathComponent("index.html")
        }
        guard FileManager.default.fileExists(atPath: file.path) else { return text(404, "Not Found", "not found") }
        // A symbolic link could lead out of the site: check where the file really is.
        let real = file.resolvingSymlinksInPath()
        guard real.path.hasPrefix(root.path + "/") else { return text(403, "Forbidden", "forbidden") }
        guard let values = try? real.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
              values.isRegularFile == true, let size = values.fileSize
        else { return text(404, "Not Found", "not found") }

        let type = types[real.pathExtension.lowercased()] ?? "application/octet-stream"
        let headers = [
            Header(name: "Content-Type", value: type),
            Header(name: "Content-Length", value: String(size)),
            Header(name: "Cache-Control", value: "no-cache"),
        ] + isolation + [Header(name: "Connection", value: "close")]
        return Reply(status: 200, reason: "OK", headers: headers, body: method == "HEAD" ? .empty : .file(real))
    }

    private static func text(_ status: Int, _ reason: String, _ message: String, extra: [Header] = []) -> Reply {
        let headers = [
            Header(name: "Content-Type", value: "text/plain; charset=utf-8"),
            Header(name: "Content-Length", value: String(message.utf8.count)),
        ] + extra + isolation + [Header(name: "Connection", value: "close")]
        return Reply(status: status, reason: reason, headers: headers, body: .text(message))
    }
}

/// One request and its reply, on a connection of its own.
private struct Exchange {
    let fd: Int32
    let root: URL

    func run() {
        defer { close(fd) }
        guard let head = readHead() else { return }
        let words = (head.components(separatedBy: "\r\n").first ?? "").components(separatedBy: " ")
        guard words.count >= 2 else { return }
        let method = words[0]
        let reply = LocalServer.reply(method: method, target: words[1], root: root)
        var lines = "HTTP/1.1 \(reply.status) \(reply.reason)\r\n"
        for header in reply.headers { lines += "\(header.name): \(header.value)\r\n" }
        lines += "\r\n"
        guard sendAll(Data(lines.utf8)), method != "HEAD" else { return }
        switch reply.body {
        case .empty: return
        case .text(let message): _ = sendAll(Data(message.utf8))
        case .file(let url): sendFile(url)
        }
    }

    /// The request line and headers, or nil if the client sent something else.
    private func readHead() -> String? {
        let end = Data("\r\n\r\n".utf8)
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while data.count < 65536 {
            let n = recv(fd, &buffer, buffer.count, 0)
            if n < 0 && errno == EINTR { continue }
            if n <= 0 { return nil }
            data.append(contentsOf: buffer[0..<n])
            if data.range(of: end) != nil { return String(decoding: data, as: UTF8.self) }
        }
        return nil
    }

    private func sendFile(_ url: URL) {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return }
        defer { try? handle.close() }
        while let chunk = try? handle.read(upToCount: 262_144), !chunk.isEmpty {
            guard sendAll(chunk) else { return }
        }
    }

    private func sendAll(_ data: Data) -> Bool {
        data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) -> Bool in
            guard let base = raw.baseAddress else { return true }
            var offset = 0
            while offset < raw.count {
                let n = send(fd, base + offset, raw.count - offset, 0)
                if n < 0 {
                    if errno == EINTR { continue }
                    return false
                }
                offset += n
            }
            return true
        }
    }
}
