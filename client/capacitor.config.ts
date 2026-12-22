import type { CapacitorConfig } from "@capacitor/cli"

const config: CapacitorConfig = {
  appId: "com.skyapp.skyledger",
  appName: "sky账本",
  webDir: "dist",
  loggingBehavior: "none",
  server: {
    androidScheme: "https",
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
}

export default config
