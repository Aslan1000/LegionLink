import SwiftUI

struct SettingsWatchView: View {
    @EnvironmentObject private var client: WatchLegionClient
    var onConnected: () -> Void

    @State private var ip: String = ""
    @State private var portText: String = "8765"
    @State private var remoteUrl: String = ""
    @State private var pin: String = ""
    @State private var mode: WatchConnectionMode = .auto

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                Text("ПОДКЛЮЧЕНИЕ ПК")
                    .font(.system(size: 11, weight: .black))
                    .foregroundColor(LegionTheme.cyan)

                HStack(spacing: 4) {
                    ForEach(WatchConnectionMode.allCases) { m in
                        let selected = mode == m
                        Button {
                            mode = m
                        } label: {
                            Text(m.title)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundColor(selected ? .black : LegionTheme.muted)
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 6)
                                .background(
                                    RoundedRectangle(cornerRadius: 8)
                                        .fill(selected ? LegionTheme.cyan : LegionTheme.card)
                                )
                        }
                        .buttonStyle(.plain)
                    }
                }

                VStack(alignment: .leading, spacing: 3) {
                    Text("IP (Wi-Fi)")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundColor(LegionTheme.muted)
                    TextField("192.168.0.13", text: $ip)
                        .font(.system(size: 12))
                }

                VStack(alignment: .leading, spacing: 3) {
                    Text("PIN (6 цифр)")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundColor(LegionTheme.muted)
                    TextField("704086", text: $pin)
                        .font(.system(size: 13, weight: .bold))
                }

                VStack(alignment: .leading, spacing: 3) {
                    Text("Интернет URL")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundColor(LegionTheme.muted)
                    TextField("https://...trycloudflare.com", text: $remoteUrl)
                        .font(.system(size: 11))
                }

                VStack(alignment: .leading, spacing: 3) {
                    Text("Порт")
                        .font(.system(size: 9, weight: .bold))
                        .foregroundColor(LegionTheme.muted)
                    TextField("8765", text: $portText)
                        .font(.system(size: 12))
                }

                Button {
                    var updated = client.config
                    updated.ip = ip
                    updated.port = Int(portText) ?? 8765
                    updated.remoteUrl = remoteUrl
                    updated.token = pin
                    updated.mode = mode
                    client.saveConfig(updated, autoConnect: true)
                    onConnected()
                } label: {
                    Text("Подключиться")
                        .font(.system(size: 12, weight: .black))
                        .foregroundColor(.black)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .background(Capsule().fill(LegionTheme.cyan))
                }
                .buttonStyle(.plain)

                if client.status == .connected {
                    Button {
                        client.disconnect()
                    } label: {
                        Text("Отключиться")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundColor(LegionTheme.red)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 7)
                            .background(Capsule().fill(LegionTheme.red.opacity(0.18)))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 4)
        }
        .onAppear {
            ip = client.config.ip
            portText = String(client.config.port)
            remoteUrl = client.config.remoteUrl
            pin = client.config.token
            mode = client.config.mode
        }
    }
}
