import { readFileSync } from "node:fs"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"

function readAppVersion(): string {
  try {
    const raw = readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim()
    if (raw) return raw
  } catch { /* fallback to default version */ }
  return "2.2.0"
}

const appVersion = readAppVersion()

const CHART_PKGS = ["d3-"]
const UI_PKGS = [
  "@radix-ui",
  "vaul",
  "sonner",
  "lucide-react",
]

const LAZY_PKGS = [
  "cmdk/",
  "react-day-picker/",
  "date-fns/",
  "@date-fns/",
  "@radix-ui/react-select/",
  "@radix-ui/react-switch/",
  "@radix-ui/react-tabs/",
]

const PURE_MODULES = [
  "/features/books/MemberHome.tsx",
  "/features/ledger/Page.tsx",
  "/features/settings/Page.tsx",
  "/features/settings/index.ts",
  "/components/ui/date-picker.tsx",
  "/components/ui/select.tsx",
  "/components/ui/switch.tsx",
]

const QUERY_PKGS = ["@tanstack"]

function chunkNameForModule(id: string): string | null {
  const norm = id.replaceAll("\\", "/")
  if (!norm.includes("/node_modules/")) return null
  const tail = norm.split("/node_modules/").pop() || ""
  if (CHART_PKGS.some((p) => tail.startsWith(p))) return "charts"
  if (LAZY_PKGS.some((p) => tail.startsWith(p))) return null
  if (UI_PKGS.some((p) => tail.startsWith(p))) return "ui"
  if (QUERY_PKGS.some((p) => tail.startsWith(p))) return "query"
  return "vendor"
}

export default defineConfig({
  base: "./",
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  plugins: [react(), tailwind()],
  build: {
    rolldownOptions: {
      treeshake: {
        moduleSideEffects(id) {
          const path = id.replaceAll("\\", "/")
          return !PURE_MODULES.some((suffix) => path.endsWith(suffix))
        },
      },
      output: {
        codeSplitting: {
          groups: [
            {
              debugName: "vendor-split",
              name: chunkNameForModule,
            },
          ],
        },
      },
    },
  },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:8080" } },
})
