import Darwin
import Foundation

/// Which files the app holds open now (ADR 0031). Account deletion removes a store's files only once SQLite has none
/// of them open: Core Data closes a store's files a little after the last reference to it is gone, not at once.
///
/// Reads the path of each of the app's own file descriptors with `fcntl(F_GETPATH)`; nothing is opened, read or sent.
/// The paths are the resolved ones (`/private/var/...` for a folder reached through `/var`).
enum OpenFiles {
    /// The paths of every file the app holds open now.
    static func paths() -> [String] {
        var result: [String] = []
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        for descriptor in 0..<getdtablesize() {
            let found = buffer.withUnsafeMutableBytes { bytes -> Bool in
                guard let base = bytes.baseAddress else {
                    return false
                }
                return fcntl(descriptor, F_GETPATH, base) != -1
            }
            if found {
                let bytes = buffer.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }
                result.append(String(decoding: bytes, as: UTF8.self))
            }
        }
        return result
    }

    /// The open files among `urls`, compared by their last three path components (the stores folder's parent, the
    /// stores folder and the file name): a folder reached through a symbolic link still matches, and a file of the
    /// same name in another folder does not.
    static func open(among urls: [URL]) -> [String] {
        let wanted = Set(urls.map(tail))
        return paths().filter { path in wanted.contains(tail(URL(filePath: path))) }
    }

    private static func tail(_ url: URL) -> String {
        url.pathComponents.suffix(3).joined(separator: "/")
    }
}
