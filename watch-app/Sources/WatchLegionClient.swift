import Combine
import Foundation
import WatchKit

@MainActor
final class WatchLegionClient: ObservableObject {
    @Published var config: WatchPCConfig
    @Published var status: WatchConnectionStatus = .disconnected
    @Published var transport: WatchTransport = .lan
    @Published var hostName: String = "Lenovo Legion"
    @Published var telemetry: TelemetryData?
    @Published var macros: [WatchMacro] = []
    @Published var toastText: String?

    private let storageKey = "legionlink.watch.config.v1"
    private var session: URLSession
    private var task: URLSessionWebSocketTask?
    private var isManualDisconnect = false
    private var reconnectWorkItem: DispatchWorkItem?
    private var failoverWorkItem: DispatchWorkItem?
    private var toastWorkItem: DispatchWorkItem?
    private var hasOpenedCurrentSocket = false

    init() {
        let cfg = URLSessionConfiguration.default
        cfg.waitsForConnectivity = false
        cfg.timeoutIntervalForRequest = 6
        self.session = URLSession(configuration: cfg)

        if let data = UserDefaults.standard.data(forKey: storageKey),
           let decoded = try? JSONDecoder().decode(WatchPCConfig.self, from: data) {
            self.config = decoded
            self.hostName = decoded.name
        } else {
            self.config = WatchPCConfig()
        }

        if !self.config.token.isEmpty && (!self.config.ip.isEmpty || !self.config.remoteUrl.isEmpty) {
            connect()
        }
    }

    func saveConfig(_ newConfig: WatchPCConfig, autoConnect: Bool = true) {
        var cleaned = newConfig
        cleaned.ip = cleaned.ip.trimmingCharacters(in: .whitespacesAndNewlines)
        cleaned.remoteUrl = cleaned.remoteUrl
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        cleaned.token = cleaned.token.trimmingCharacters(in: .whitespacesAndNewlines)
        self.config = cleaned
        if !cleaned.name.isEmpty {
            self.hostName = cleaned.name
        }
        persistConfig()
        if autoConnect {
            connect()
        }
    }

    private func persistConfig() {
        if let encoded = try? JSONEncoder().encode(config) {
            UserDefaults.standard.set(encoded, forKey: storageKey)
        }
    }

    func connect(forcedTransport: WatchTransport? = nil) {
        cancelTimers()
        closeSocket(manual: false)

        guard !config.token.isEmpty else {
            status = .error("Введите PIN")
            return
        }

        let targetTransport: WatchTransport
        if let forced = forcedTransport {
            targetTransport = forced
        } else if config.mode == .internet {
            targetTransport = .internet
        } else if config.ip.isEmpty && !config.remoteUrl.isEmpty {
            targetTransport = .internet
        } else {
            targetTransport = .lan
        }

        guard let url = buildWebSocketURL(for: targetTransport) else {
            status = .error("Нет IP / URL")
            return
        }

        isManualDisconnect = false
        hasOpenedCurrentSocket = false
        transport = targetTransport
        status = .connecting

        let wsTask = session.webSocketTask(with: url)
        self.task = wsTask
        wsTask.resume()

        // Fast LAN -> Internet failover on Watch when away from home
        if config.mode == .auto && targetTransport == .lan && !config.remoteUrl.isEmpty {
            let item = DispatchWorkItem { [weak self] in
                guard let self else { return }
                if !self.hasOpenedCurrentSocket && !self.isManualDisconnect {
                    self.connect(forcedTransport: .internet)
                }
            }
            failoverWorkItem = item
            DispatchQueue.main.asyncAfter(deadline: .now() + 2.8, execute: item)
        }

        listen(wsTask)
    }

    func disconnect() {
        cancelTimers()
        closeSocket(manual: true)
        status = .disconnected
    }

    private func closeSocket(manual: Bool) {
        isManualDisconnect = manual
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
    }

    private func cancelTimers() {
        reconnectWorkItem?.cancel()
        reconnectWorkItem = nil
        failoverWorkItem?.cancel()
        failoverWorkItem = nil
    }

    private func buildWebSocketURL(for transport: WatchTransport) -> URL? {
        let escapedToken = config.token.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? config.token
        if transport == .internet {
            var base = config.remoteUrl
            guard !base.isEmpty else { return nil }
            if base.hasPrefix("https://") {
                base = "wss://" + base.dropFirst("https://".count)
            } else if base.hasPrefix("http://") {
                base = "ws://" + base.dropFirst("http://".count)
            } else if !base.hasPrefix("ws://") && !base.hasPrefix("wss://") {
                base = "wss://" + base
            }
            return URL(string: "\(base)/ws?token=\(escapedToken)")
        } else {
            let host = config.ip
            guard !host.isEmpty else { return nil }
            if host.hasPrefix("https://") || host.hasPrefix("wss://") || host.contains("trycloudflare.com") {
                let clean = host
                    .replacingOccurrences(of: "https://", with: "")
                    .replacingOccurrences(of: "http://", with: "")
                    .replacingOccurrences(of: "wss://", with: "")
                    .replacingOccurrences(of: "ws://", with: "")
                    .trimmingCharacters(in: CharacterSet(charactersIn: "/"))
                return URL(string: "wss://\(clean)/ws?token=\(escapedToken)")
            }
            return URL(string: "ws://\(host):\(config.port)/ws?token=\(escapedToken)")
        }
    }

    private func listen(_ activeTask: URLSessionWebSocketTask) {
        activeTask.receive { [weak self] result in
            Task { @MainActor [weak self] in
                guard let self, self.task === activeTask else { return }
                switch result {
                case .success(let message):
                    if !self.hasOpenedCurrentSocket {
                        self.hasOpenedCurrentSocket = true
                        self.failoverWorkItem?.cancel()
                        self.status = .connected
                        WKInterfaceDevice.current().play(.success)
                    }
                    switch message {
                    case .string(let text):
                        self.handleIncomingText(text)
                    case .data(let data):
                        if let text = String(data: data, encoding: .utf8) {
                            self.handleIncomingText(text)
                        }
                    @unknown default:
                        break
                    }
                    self.listen(activeTask)

                case .failure:
                    guard !self.isManualDisconnect else {
                        self.status = .disconnected
                        return
                    }
                    if !self.hasOpenedCurrentSocket && self.config.mode == .auto && self.transport == .lan && !self.config.remoteUrl.isEmpty {
                        self.connect(forcedTransport: .internet)
                        return
                    }
                    self.status = .connecting
                    self.scheduleReconnect()
                }
            }
        }
    }

    private func scheduleReconnect() {
        reconnectWorkItem?.cancel()
        let nextTransport: WatchTransport =
            (config.mode == .auto && !config.ip.isEmpty && !config.remoteUrl.isEmpty)
            ? (transport == .lan ? .internet : .lan)
            : transport

        let item = DispatchWorkItem { [weak self] in
            guard let self, !self.isManualDisconnect else { return }
            self.connect(forcedTransport: nextTransport)
        }
        reconnectWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 3.0, execute: item)
    }

    private func handleIncomingText(_ text: String) {
        guard let data = text.data(using: .utf8),
              let envelope = try? JSONDecoder().decode(TelemetryEnvelope.self, from: data) else {
            return
        }

        switch envelope.type {
        case "hello":
            if let host = envelope.host, !host.isEmpty {
                hostName = host
                config.name = host
            }
            if let remote = envelope.remote_url, !remote.isEmpty, remote != config.remoteUrl {
                config.remoteUrl = remote
            }
            persistConfig()
            if let list = envelope.macros {
                macros = list
            }
        case "telemetry":
            if let snap = envelope.data {
                telemetry = snap
                if let remote = snap.system?.remote_url, !remote.isEmpty, remote != config.remoteUrl {
                    config.remoteUrl = remote
                    persistConfig()
                }
            }
        case "macros_updated":
            if let list = envelope.macros {
                macros = list
            }
        case "ack":
            if let msg = envelope.message, !msg.isEmpty {
                showToast(msg)
                if envelope.ok == false {
                    WKInterfaceDevice.current().play(.failure)
                }
            }
        case "error":
            if envelope.code == "AUTH_FAILED" {
                isManualDisconnect = true
                status = .error("Неверный PIN")
                WKInterfaceDevice.current().play(.failure)
            }
        default:
            break
        }
    }

    func sendCommand(_ action: String, params: [String: Any] = [:], haptic: WKHapticType? = .click) {
        guard let activeTask = task, status == .connected else {
            showToast("Нет связи с ПК")
            WKInterfaceDevice.current().play(.failure)
            return
        }

        if let h = haptic {
            WKInterfaceDevice.current().play(h)
        }

        let payload: [String: Any] = [
            "type": "command",
            "id": "\(Int(Date().timeIntervalSince1970 * 1000))",
            "token": config.token,
            "action": action,
            "params": params,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let jsonStr = String(data: data, encoding: .utf8) else {
            return
        }

        activeTask.send(.string(jsonStr)) { _ in }
    }

    func showToast(_ message: String) {
        toastWorkItem?.cancel()
        toastText = message
        let item = DispatchWorkItem { [weak self] in
            self?.toastText = nil
        }
        toastWorkItem = item
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0, execute: item)
    }
}
