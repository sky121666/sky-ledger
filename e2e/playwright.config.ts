import fs from "node:fs"
import { defineConfig } from "@playwright/test"

const systemChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const chromePath = process.env.PLAYWRIGHT_CHROME_PATH || (fs.existsSync(systemChrome) ? systemChrome : undefined)

export default defineConfig({
  testDir: "./tests",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: 0,
  reporter: "list",
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    trace: "retain-on-failure",
    launchOptions: chromePath ? { executablePath: chromePath } : undefined,
  },
})
