import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwind from "@tailwindcss/vite"
import { fileURLToPath } from "node:url"

const CHART_PKGS = [
  "recharts",
  "d3-",
  "victory-vendor",
  "decimal.js-light",
  "es-toolkit",
  "@reduxjs",
  "react-redux",
  "immer",
  "reselect",
]
const UI_PKGS = [
  "@radix-ui",
  "cmdk",
  "vaul",
  "sonner",
  "react-day-picker",
  "date-fns",
  "lucide-react",
]

const MOTION_PKGS = ["motion", "framer-motion", "@number-flow", "number-flow"]
const QUERY_PKGS = ["@tanstack"]

function chunkNameForModule(id: string): string | null {
  const norm = id.replaceAll("\\", "/")
  if (!norm.includes("/node_modules/")) return null
  const tail = norm.split("/node_modules/").pop() || ""
  if (CHART_PKGS.some((p) => tail.startsWith(p))) return "charts"
  if (UI_PKGS.some((p) => tail.startsWith(p))) return "ui"
  if (MOTION_PKGS.some((p) => tail.startsWith(p))) return "motion"
  if (QUERY_PKGS.some((p) => tail.startsWith(p))) return "query"
  return "vendor"
}

export default defineConfig({
  base: "./",
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  plugins: [react(), tailwind()],
  build: {
    rolldownOptions: {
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
