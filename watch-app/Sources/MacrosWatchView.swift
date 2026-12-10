import SwiftUI
import UIKit

struct MacrosWatchView: View {
    @EnvironmentObject private var client: WatchLegionClient

    private let columns = [
        GridItem(.flexible(), spacing: 6),
        GridItem(.flexible(), spacing: 6),
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                HStack {
                    Text("МАКРОСЫ")
                        .font(.system(size: 12, weight: .black))
                        .foregroundColor(LegionTheme.cyan)
                    Spacer()
                    Button {
                        client.sendCommand("get_macros")
                    } label: {
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 11, weight: .bold))
                            .foregroundColor(LegionTheme.cyan)
                    }
                    .buttonStyle(.plain)
                }

                if client.macros.isEmpty {
                    VStack(spacing: 6) {
                        Image(systemName: "square.grid.2x2")
                            .font(.system(size: 22))
                            .foregroundColor(LegionTheme.muted)
                        Text("Подключитесь к ПК, чтобы загрузить макросы")
                            .font(.system(size: 11))
                            .foregroundColor(LegionTheme.muted)
                            .multilineTextAlignment(.center)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 20)
                } else {
                    LazyVGrid(columns: columns, spacing: 6) {
                        ForEach(client.macros) { macro in
                            let accent = LegionTheme.color(fromHex: macro.color)
                            Button {
                                client.sendCommand("run_macro", params: ["id": macro.id])
                            } label: {
                                VStack(spacing: 5) {
                                    if let uiImage = decodeDataURIImage(macro.image) {
                                        Image(uiImage: uiImage)
                                            .resizable()
                                            .scaledToFill()
                                            .frame(width: 28, height: 28)
                                            .clipShape(RoundedRectangle(cornerRadius: 7))
                                    } else {
                                        Image(systemName: LegionTheme.sfSymbol(forIonicon: macro.icon))
                                            .font(.system(size: 18, weight: .bold))
                                            .foregroundColor(accent)
                                    }
                                    Text(macro.label)
                                        .font(.system(size: 10, weight: .bold))
                                        .foregroundColor(.white)
                                        .lineLimit(1)
                                }
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 10)
                                .padding(.horizontal, 4)
                                .background(
                                    RoundedRectangle(cornerRadius: 12)
                                        .fill(LegionTheme.card)
                                        .overlay(
                                            RoundedRectangle(cornerRadius: 12)
                                                .stroke(accent.opacity(0.45), lineWidth: 1)
                                        )
                                )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
            .padding(.horizontal, 4)
        }
    }

    private func decodeDataURIImage(_ dataUri: String?) -> UIImage? {
        guard let uri = dataUri,
              let commaIdx = uri.firstIndex(of: ",") else {
            return nil
        }
        let b64 = String(uri[uri.index(after: commaIdx)...])
        guard let data = Data(base64Encoded: b64) else { return nil }
        return UIImage(data: data)
    }
}
