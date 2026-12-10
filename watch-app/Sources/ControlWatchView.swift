import SwiftUI

struct ControlWatchView: View {
    @EnvironmentObject private var client: WatchLegionClient
    @State private var crownVolume: Double = 50
    @State private var lastSentVolume: Int = -1
    @State private var confirmSleep = false

    private var activeMode: String {
        (client.telemetry?.power?.power_mode ?? "balanced").lowercased()
    }

    private var conservationOn: Bool {
        client.telemetry?.power?.conservation_mode ?? false
    }

    private var isMuted: Bool {
        client.telemetry?.audio?.muted ?? false
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                Text("LEGION")
                    .font(.system(size: 12, weight: .black))
                    .foregroundColor(LegionTheme.cyan)
                    .frame(maxWidth: .infinity, alignment: .leading)

                // 3 Compact Performance Modes
                HStack(spacing: 5) {
                    modeButton(key: "quiet", title: "Тихий", icon: "leaf.fill", color: LegionTheme.cyan)
                    modeButton(key: "balanced", title: "Баланс", icon: "gauge.medium", color: LegionTheme.blue)
                    modeButton(key: "performance", title: "Турбо", icon: "flame.fill", color: LegionTheme.red)
                }

                // Conservation Mode (80%) Toggle
                Button {
                    client.sendCommand("set_conservation_mode", params: ["enabled": !conservationOn])
                } label: {
                    HStack {
                        Image(systemName: "shield.checkmark.fill")
                            .foregroundColor(conservationOn ? LegionTheme.green : LegionTheme.muted)
                        Text("АКБ 80%")
                            .font(.system(size: 12, weight: .bold))
                            .foregroundColor(.white)
                        Spacer()
                        Text(conservationOn ? "ВКЛ" : "ВЫКЛ")
                            .font(.system(size: 10, weight: .black))
                            .foregroundColor(conservationOn ? LegionTheme.green : LegionTheme.muted)
                    }
                    .padding(.horizontal, 10)
                    .padding(.vertical, 9)
                    .background(
                        RoundedRectangle(cornerRadius: 12)
                            .fill(conservationOn ? LegionTheme.green.opacity(0.18) : LegionTheme.card)
                            .overlay(
                                RoundedRectangle(cornerRadius: 12)
                                    .stroke(conservationOn ? LegionTheme.green : Color.clear, lineWidth: 1)
                            )
                    )
                }
                .buttonStyle(.plain)

                // Digital Crown Volume Card
                VStack(spacing: 6) {
                    HStack {
                        Image(systemName: isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                            .foregroundColor(isMuted ? LegionTheme.red : LegionTheme.cyan)
                        Text("Громкость (Crown)")
                            .font(.system(size: 10, weight: .bold))
                            .foregroundColor(LegionTheme.muted)
                        Spacer()
                        Text(isMuted ? "MUTE" : "\(Int(round(crownVolume)))%")
                            .font(.system(size: 12, weight: .black))
                            .foregroundColor(isMuted ? LegionTheme.red : LegionTheme.cyan)
                    }

                    ProgressView(value: crownVolume, total: 100)
                        .tint(isMuted ? LegionTheme.red : LegionTheme.cyan)

                    HStack(spacing: 6) {
                        volStepBtn(icon: "minus") {
                            client.sendCommand("volume_down", params: ["step": 5])
                        }
                        volStepBtn(icon: isMuted ? "speaker.wave.2.fill" : "speaker.slash.fill") {
                            client.sendCommand("volume_mute")
                        }
                        volStepBtn(icon: "plus") {
                            client.sendCommand("volume_up", params: ["step": 5])
                        }
                    }
                }
                .padding(9)
                .background(RoundedRectangle(cornerRadius: 13).fill(LegionTheme.card))
                .focusable(true)
                .digitalCrownRotation(
                    $crownVolume,
                    from: 0.0,
                    through: 100.0,
                    by: 2.0,
                    sensitivity: .medium,
                    isContinuous: false,
                    isHapticFeedbackEnabled: true
                )
                .onChange(of: crownVolume) { _, newValue in
                    let rounded = Int(round(newValue))
                    if abs(rounded - lastSentVolume) >= 2 {
                        lastSentVolume = rounded
                        client.sendCommand("volume_set", params: ["level": rounded], haptic: nil)
                    }
                }
                .onChange(of: client.telemetry?.audio?.volume) { _, serverVol in
                    if let v = serverVol, abs(v - Int(round(crownVolume))) >= 3 {
                        crownVolume = Double(v)
                        lastSentVolume = v
                    }
                }

                // Media Transport
                HStack(spacing: 6) {
                    mediaBtn(icon: "backward.fill") { client.sendCommand("media_prev") }
                    mediaBtn(icon: "playpause.fill", accent: LegionTheme.cyan) {
                        client.sendCommand("media_play_pause")
                    }
                    mediaBtn(icon: "forward.fill") { client.sendCommand("media_next") }
                }

                // Power Actions: Lock & Sleep
                HStack(spacing: 6) {
                    Button {
                        client.sendCommand("system_lock")
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "lock.fill")
                            Text("Блок")
                        }
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(LegionTheme.cyan)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(RoundedRectangle(cornerRadius: 11).fill(LegionTheme.card))
                    }
                    .buttonStyle(.plain)

                    Button {
                        confirmSleep = true
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "moon.fill")
                            Text("Сон")
                        }
                        .font(.system(size: 11, weight: .bold))
                        .foregroundColor(LegionTheme.red)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 9)
                        .background(RoundedRectangle(cornerRadius: 11).fill(LegionTheme.red.opacity(0.16)))
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, 4)
        }
        .alert("Перевести ПК в сон?", isPresented: $confirmSleep) {
            Button("В сон", role: .destructive) {
                client.sendCommand("system_sleep")
            }
            Button("Отмена", role: .cancel) {}
        }
        .onAppear {
            if let v = client.telemetry?.audio?.volume {
                crownVolume = Double(v)
                lastSentVolume = v
            }
        }
    }

    private func modeButton(key: String, title: String, icon: String, color: Color) -> some View {
        let isActive = activeMode == key
        return Button {
            client.sendCommand("set_power_mode", params: ["mode": key])
        } label: {
            VStack(spacing: 4) {
                Image(systemName: icon)
                    .font(.system(size: 14, weight: .bold))
                    .foregroundColor(isActive ? color : LegionTheme.muted)
                Text(title)
                    .font(.system(size: 9, weight: .bold))
                    .foregroundColor(isActive ? color : .white)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 9)
            .background(
                RoundedRectangle(cornerRadius: 11)
                    .fill(isActive ? color.opacity(0.22) : LegionTheme.card)
                    .overlay(
                        RoundedRectangle(cornerRadius: 11)
                            .stroke(isActive ? color : Color.clear, lineWidth: 1.2)
                    )
            )
        }
        .buttonStyle(.plain)
    }

    private func volStepBtn(icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 12, weight: .bold))
                .foregroundColor(.white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 7)
                .background(RoundedRectangle(cornerRadius: 9).fill(LegionTheme.cardElevated))
        }
        .buttonStyle(.plain)
    }

    private func mediaBtn(icon: String, accent: Color? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(.system(size: 13, weight: .bold))
                .foregroundColor(accent != nil ? .black : .white)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 10)
                .background(
                    RoundedRectangle(cornerRadius: 11)
                        .fill(accent ?? LegionTheme.card)
                )
        }
        .buttonStyle(.plain)
    }
}
