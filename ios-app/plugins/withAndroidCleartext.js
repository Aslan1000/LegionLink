const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Enables android:usesCleartextTraffic="true" so Android 9+ allows local LAN
 * WebSocket connections (ws://192.168.x.x:8765/ws) in addition to wss:// Cloudflare tunnels.
 */
module.exports = function withAndroidCleartext(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    const app = manifest.application && manifest.application[0];
    if (app && app.$) {
      app.$['android:usesCleartextTraffic'] = 'true';
    }
    return cfg;
  });
};
