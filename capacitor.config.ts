import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.waelchetoui.clavier.oriental',
  appName: 'Korg Oriental Commander',
  webDir: 'dist',
  server: {
    url: 'https://github.io',
    cleartext: true,
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
