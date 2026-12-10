import SwiftUI

struct DashboardWatchView: View {
    @EnvironmentObject private var client: WatchLegionClient
    var onOpenSettings: () -> Void

    private var statusColor: Color {
        switch client.status {
        case .connected:
            return client.transport == .internet ? LegionTheme.cyan : LegionTheme.green
        case .connecting:
            return LegionTheme.amber
        case .error:
            return LegionTheme.red
        case .disconnected:
            return LegionTheme.muted
        }
    }

    private var statusLabel: String {
        switch client.status {
        case .connected:
            return client.transport == .internet ? "WEB" : "LAN"
        case .connecting:
            return "..."
        case .error(let msg):
            return msg
        case .disconnected:
            return "OFF"
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                // Compact Top Bar
                HStack(spacing: 6) {
                    Text(client.hostName)
                        .font(.system(size: 13, weight: .heavy))
                        .foregroundColor(.white)
                        .lineLimit(1)

                    Spacer(minLength: 2)

                    Button(action: onOpenSettings) {
                        HStack(spacing: 4) {
                            Circle()
                                .fill(statusColor)
                                .frame(width: 6, height: 6)
                            Text(statusLabel)
                                .font(.system(size: 10, weight: .bold))
                                .foregroundColor(statusColor)
                        }
                        .padding(.horizontal, 7)
                        .padding(.vertical, 3)
                        .background(Capsule().fill(statusColor.opacity(0.18)))
                    }
                    .buttonStyle(.plain)
                }

                if let tel = client.telemetry {
                    // Dual Circular Gauges: CPU + GPU
                    HStack(spacing: 8) {
                        watchGaugeCard(
                            title: "CPU",
                            load: tel.cpu?.usage_percent ?? 0,
                            temp: tel.cpu?.temperature_c,
                            accent: LegionTheme.cyan
                        )
                        watchGaugeCard(
                            title: "GPU",
                            load: tel.gpu?.usage_percent ?? 0,
                            temp: tel.gpu?.temperature_c,
                            accent: (tel.gpu?.available ?? false) ? LegionTheme.red : LegionTheme.muted
                        )
                    }

                    // RAM Progress Bar
                    VStack(alignment: .leading, spacing: 4) {
                        HStack {
                            Text("ОЗУ")
                                .font(.system(size: 10, weight: .bold))
                                .foregroundColor(LegionTheme.muted)
                            Spacer()
                            Text(String(format: "%.1f / %.0f ГБ", tel.ram?.used_gb ?? 0, tel.ram?.total_gb ?? 0))
                                .font(.system(size: 10, weight: .bold))
                                .foregroundColor(.white)
                        }
                        ProgressView(value: min(100, max(0, tel.ram?.percent ?? 0)), total: 100)
                            .tint(LegionTheme.cyan)
                    }
                    .padding(8)
                    .background(RoundedRectangle(cornerRadius: 12).fill(LegionTheme.card))

                    // Compact Pills: Battery + Refresh Rate + Active Mode
                    HStack(spacing: 6) {
                        compactPill(
                            icon: (tel.battery?.plugged_in ?? false) ? "bolt.fill" : "battery.75",
                            text: "\(tel.battery?.percent ?? 100)%",
                            color: LegionTheme.green
                        )
                        compactPill(
                            icon: "display",
                            text: tel.display?.refresh_rate_hz != nil ? "\(tel.display!.refresh_rate_hz!) Гц" : "—",
                            color: LegionTheme.cyan
                        )
                    }

                    HStack(spacing: 6) {
                        let mode = (tel.power?.power_mode ?? "balanced").uppercased()
                        let modeColor: Color = mode == "PERFORMANCE" ? LegionTheme.red : (mode == "QUIET" ? LegionTheme.cyan : LegionTheme.blue)
                        compactPill(
                            icon: mode == "PERFORMANCE" ? "flame.fill" : (mode == "QUIET" ? "leaf.fill" : "gauge.medium"),
                            text: mode,
                            color: modeColor
                        )
                        compactPill(
                            icon: (tel.audio?.muted ?? false) ? "speaker.slash.fill" : "speaker.wave.2.fill",
                            text: (tel.audio?.muted ?? false) ? "MUTE" : "\(tel.audio?.volume ?? 0)%",
                            color: (tel.audio?.muted ?? false) ? LegionTheme.red : LegionTheme.blue
                        )
                    }
                } else {
                    VStack(spacing: 8) {
                        Image(systemName: "laptopcomputer")
                            .font(.system(size: 26))
                            .foregroundColor(LegionTheme.cyan)
                        Text(client.status == .connecting ? "Подключение..." : "Нет связи с ПК")
                            .font(.system(size: 13, weight: .bold))
                            .foregroundColor(.white)
                        Button("Настроить ПК") {
                            onOpenSettings()
                        }
                        .font(.system(size: 12, weight: .bold))
                        .tint(LegionTheme.cyan)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 16)
                    .background(RoundedRectangle(cornerRadius: 14).fill(LegionTheme.card))
                }
            }
            .padding(.horizontal, 4)
        }
    }

    private func watchGaugeCard(title: String, load: Double, temp: Double?, accent: Color) -> some View {
        let clampedLoad = min(100, max(0, load))
        return VStack(spacing: 4) {
            Text(title)
                .font(.system(size: 10, weight: .heavy))
                .foregroundColor(accent)

            Gauge(value: clampedLoad, in: 0...100) {
                EmptyView()
            } currentValueLabel: {
                VStack(spacing: 0) {
                    if let t = temp {
                        Text("\(Int(round(t)))°")
                            .font(.system(size: 14, weight: .black))
                            .foregroundColor(LegionTheme.tempColor(t))
                    } else {
                        Text("\(Int(round(clampedLoad)))%")
                            .font(.system(size: 14, weight: .black))
                            .foregroundColor(.white)
                    }
                }
            }
            .gaugeStyle(.accessoryCircularCapacity)
            .tint(accent)
            .scaleEffect(0.95)

            Text("\(Int(round(clampedLoad)))%")
                .font(.system(size: 10, weight: .semibold))
                .foregroundColor(LegionTheme.muted)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(RoundedRectangle(cornerRadius: 14).fill(LegionTheme.card))
    }

    private func compactPill(icon: String, text: String, color: Color) -> some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
                .font(.system(size: 10, weight: .bold))
                .foregroundColor(color)
            Text(text)
                .font(.system(size: 10, weight: .bold))
                .foregroundColor(.white)
                .lineLimit(1)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 6)
        .padding(.horizontal, 6)
        .background(RoundedRectangle(cornerRadius: 10).fill(LegionTheme.card))
    }
}
