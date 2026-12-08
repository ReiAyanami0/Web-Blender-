import Darwin
import XCTest
@testable import LocalServer

final class LocalServerTests: XCTestCase {
    private var root: URL!
    private var secret: URL!
    private var servers: [LocalServer] = []

    override func setUpWithError() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("site-\(UUID().uuidString)")
        root = folder
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("sub"), withIntermediateDirectories: true)
        try write("<!doctype html><title>home</title>", "index.html")
        try write("console.log(1)", "app.js")
        try write("\0asm", "blender.wasm")
        try write("zst", "assets.tar.zst")
        try write("raw", "data.bin")
        try write("sub home", "sub/index.html")
        try write("with space", "my file.txt")
        // A file next to the site, which must stay out of reach.
        secret = folder.deletingLastPathComponent().appendingPathComponent("secret-\(folder.lastPathComponent).txt")
        try Data("secret".utf8).write(to: secret)
    }

    override func tearDown() {
        servers.forEach { $0.stop() }
        try? FileManager.default.removeItem(at: root)
        try? FileManager.default.removeItem(at: secret)
    }

    private func write(_ text: String, _ name: String) throws {
        try Data(text.utf8).write(to: root.appendingPathComponent(name))
    }

    private func reply(_ target: String, method: String = "GET") -> LocalServer.Reply {
        LocalServer.reply(method: method, target: target, root: root)
    }

    /// What a reply sends after its headers.
    private func body(_ reply: LocalServer.Reply) -> String? {
        switch reply.body {
        case .empty: return nil
        case .text(let text): return text
        case .file(let url): return (try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) }
        }
    }

    // MARK: - Replies

    func testTheHomePageIsServedWithTheIsolationHeaders() {
        let r = reply("/")
        XCTAssertEqual(r.status, 200)
        XCTAssertEqual(body(r), "<!doctype html><title>home</title>")
        XCTAssertEqual(r.header("Content-Type"), "text/html; charset=utf-8")
        XCTAssertEqual(r.header("Content-Length"), "34")
        // Blender's threads need SharedArrayBuffer, which needs cross-origin isolation.
        XCTAssertEqual(r.header("Cross-Origin-Opener-Policy"), "same-origin")
        XCTAssertEqual(r.header("Cross-Origin-Embedder-Policy"), "require-corp")
        XCTAssertEqual(r.header("Cross-Origin-Resource-Policy"), "cross-origin")
        XCTAssertEqual(r.header("Cache-Control"), "no-cache")
    }

    func testEachFileHasItsType() {
        XCTAssertEqual(reply("/app.js").header("Content-Type"), "text/javascript; charset=utf-8")
        XCTAssertEqual(reply("/blender.wasm").header("Content-Type"), "application/wasm")
        XCTAssertEqual(reply("/assets.tar.zst").header("Content-Type"), "application/zstd")
        XCTAssertEqual(reply("/data.bin").header("Content-Type"), "application/octet-stream")
    }

    func testAFolderServesItsIndex() {
        XCTAssertEqual(body(reply("/sub/")), "sub home")
        XCTAssertEqual(body(reply("/sub")), "sub home")
    }

    func testQueriesAndEncodedNames() {
        XCTAssertEqual(body(reply("/app.js?v=2#top")), "console.log(1)")
        XCTAssertEqual(body(reply("/my%20file.txt")), "with space")
        XCTAssertEqual(body(reply("/./sub//index.html")), "sub home")
    }

    func testAMissingFileIsNotFound() {
        XCTAssertEqual(reply("/nope.js").status, 404)
        XCTAssertEqual(reply("/sub/nope/").status, 404)
    }

    func testNothingOutsideTheSiteIsServed() {
        let name = secret.lastPathComponent
        for target in ["/../\(name)", "/sub/../../\(name)", "/%2e%2e/\(name)", "/..%2f\(name)", "/sub/%2E%2E/%2E%2E/\(name)"] {
            let r = reply(target)
            XCTAssertTrue([403, 404].contains(r.status), "\(target): \(r.status)")
            XCTAssertNotEqual(body(r), "secret", target)
        }
        XCTAssertEqual(reply(name).status, 400, "a target must start with /")
    }

    func testALinkLeadingOutsideTheSiteIsRefused() throws {
        try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("link.txt"), withDestinationURL: secret)
        let r = reply("/link.txt")
        XCTAssertEqual(r.status, 403)
        XCTAssertNotEqual(body(r), "secret")
    }

    func testOnlyGetAndHeadAreAllowed() {
        let r = reply("/app.js", method: "POST")
        XCTAssertEqual(r.status, 405)
        XCTAssertEqual(r.header("Allow"), "GET, HEAD")
    }

    func testHeadSendsTheHeadersOnly() {
        let r = reply("/app.js", method: "HEAD")
        XCTAssertEqual(r.status, 200)
        XCTAssertEqual(r.header("Content-Length"), "14")
        XCTAssertEqual(r.body, .empty)
    }

    // MARK: - Over the loopback

    private func started(_ ports: [UInt16] = [0]) throws -> LocalServer {
        let server = LocalServer(root: root)
        servers.append(server)
        try server.start(ports: ports)
        return server
    }

    func testItServesOverTheLoopback() throws {
        let server = try started()
        XCTAssertGreaterThan(server.port, 0)
        XCTAssertTrue(server.isRunning)
        let (head, body) = try fetch(server.port, "GET /app.js HTTP/1.1\r\nHost: localhost\r\n\r\n")
        XCTAssertTrue(head.hasPrefix("HTTP/1.1 200 OK\r\n"), head)
        XCTAssertTrue(head.contains("\r\nCross-Origin-Embedder-Policy: require-corp\r\n"), head)
        XCTAssertEqual(String(decoding: body, as: UTF8.self), "console.log(1)")
    }

    func testLargeFilesArriveWhole() throws {
        var bytes = [UInt8](repeating: 0, count: 5 * 1024 * 1024 + 7)
        for i in bytes.indices { bytes[i] = UInt8(truncatingIfNeeded: i &* 2_654_435_761 >> 13) }
        try Data(bytes).write(to: root.appendingPathComponent("big.wasm"))
        let server = try started()
        let (head, body) = try fetch(server.port, "GET /big.wasm HTTP/1.1\r\n\r\n")
        XCTAssertTrue(head.contains("\r\nContent-Length: \(bytes.count)\r\n"), head)
        XCTAssertEqual(body, Data(bytes))
    }

    func testHeadOverTheLoopbackHasNoBody() throws {
        let server = try started()
        let (head, body) = try fetch(server.port, "HEAD /app.js HTTP/1.1\r\n\r\n")
        XCTAssertTrue(head.hasPrefix("HTTP/1.1 200 OK"), head)
        XCTAssertTrue(body.isEmpty)
    }

    func testABusyPortFallsBackToTheNextOne() throws {
        let first = try started()
        let second = try started([first.port, 0])
        XCTAssertNotEqual(second.port, first.port)
        XCTAssertTrue(try fetch(second.port, "GET / HTTP/1.1\r\n\r\n").head.hasPrefix("HTTP/1.1 200"))
    }

    func testItComesBackOnTheSamePortWhenTheSystemTakesItsSocket() throws {
        let server = try started()
        let port = server.port
        server.dropSocketForTesting() // as iOS does with the sockets of a suspended app
        Thread.sleep(forTimeInterval: 1.5)
        XCTAssertTrue(server.isRunning)
        XCTAssertEqual(server.port, port)
        XCTAssertTrue(try fetch(port, "GET / HTTP/1.1\r\n\r\n").head.hasPrefix("HTTP/1.1 200"))
    }

    func testStopFreesThePort() throws {
        let server = try started()
        let port = server.port
        server.stop()
        XCTAssertFalse(server.isRunning)
        XCTAssertThrowsError(try fetch(port, "GET / HTTP/1.1\r\n\r\n"))
        let again = try started([port])
        XCTAssertEqual(again.port, port)
    }

    // MARK: - A plain HTTP client

    private struct ClientError: Error { let call: String }

    /// Sends `request` to 127.0.0.1:`port` and reads until the server closes the connection.
    private func fetch(_ port: UInt16, _ request: String) throws -> (head: String, body: Data) {
        let fd = socket(AF_INET, SOCK_STREAM, 0)
        guard fd >= 0 else { throw ClientError(call: "socket") }
        defer { close(fd) }
        var timeout = timeval(tv_sec: 10, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let connected = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard connected == 0 else { throw ClientError(call: "connect") }
        let bytes = Array(request.utf8)
        guard send(fd, bytes, bytes.count, 0) == bytes.count else { throw ClientError(call: "send") }
        var received = Data()
        var buffer = [UInt8](repeating: 0, count: 65536)
        while true {
            let n = recv(fd, &buffer, buffer.count, 0)
            if n < 0 && errno == EINTR { continue }
            if n < 0 { throw ClientError(call: "recv") }
            if n == 0 { break }
            received.append(contentsOf: buffer[0..<n])
        }
        guard let end = received.range(of: Data("\r\n\r\n".utf8)) else { throw ClientError(call: "head") }
        let head = String(decoding: received[..<end.upperBound], as: UTF8.self)
        return (head, Data(received[end.upperBound...]))
    }
}
