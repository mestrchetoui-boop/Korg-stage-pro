import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.waelchetoui.clavier.oriental',
  appName: 'Korg Oriental Commander',
  webDir: 'dist',
  server: {
    url: 'https://github.io',
    cleartext: true,
    androidScheme: 'https',
    allowNavigation: ['mestrchetoui-boop.github.io'],
  },
  android: {
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
