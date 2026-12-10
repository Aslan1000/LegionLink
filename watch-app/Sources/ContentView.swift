import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var client: WatchLegionClient
    @State private var selectedTab: Int = 0

    var body: some View {
        ZStack(alignment: .top) {
            Color.black.ignoresSafeArea()

            TabView(selection: $selectedTab) {
                DashboardWatchView(onOpenSettings: { selectedTab = 3 })
                    .tag(0)
                ControlWatchView()
                    .tag(1)
                MacrosWatchView()
                    .tag(2)
                SettingsWatchView(onConnected: { selectedTab = 0 })
                    .tag(3)
            }
            .tabViewStyle(.page)

            if let toast = client.toastText {
                Text(toast)
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(.white)
                    .lineLimit(2)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .background(
                        Capsule()
                            .fill(LegionTheme.cardElevated.opacity(0.95))
                            .overlay(Capsule().stroke(LegionTheme.cyan, lineWidth: 1))
                    )
                    .padding(.top, 2)
                    .transition(.opacity)
            }
        }
        .animation(.easeInOut(duration: 0.2), value: client.toastText)
    }
}
