import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.waelchetoui.clavier.oriental',
  appName: 'Korg Oriental Commander',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    hostname: 'localhost',
  },
  android: {
    backgroundColor: '#07090E',
    allowMixedContent: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
