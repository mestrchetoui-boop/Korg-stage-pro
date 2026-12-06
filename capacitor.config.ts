import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.waelchetoui.clavier.oriental',
  appName: 'Korg Oriental Commander',
  webDir: 'dist',
  server: {
    url: 'https://mestrchetoui-boop.github.io/Korg-stage-pro/',
    cleartext: true,
    androidScheme: 'https',
    allowNavigation: ['mestrchetoui-boop.github.io', '*.github.io'],
  },
  android: {
    backgroundColor: '#000000',
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
