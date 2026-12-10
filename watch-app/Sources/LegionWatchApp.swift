import SwiftUI

@main
struct LegionWatchApp: App {
    @StateObject private var client = WatchLegionClient()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(client)
        }
    }
}
