import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.aden.chronometer',
  appName: 'Хронометр Адена',
  webDir: 'dist',
  android: {
    backgroundColor: '#0C0F14',
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
    hostname: 'localhost',
  },
  plugins: {
    LocalNotifications: {
      iconColor: '#D4A14A',
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0C0F14',
    },
  },
};

export default config;
