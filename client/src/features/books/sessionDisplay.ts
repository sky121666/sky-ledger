import { toast } from "sonner"
import { applyThemeDom } from "@/lib/bootCache"
import { defaultPreferences as defaults } from "@/lib/utils"

export function resetSessionDisplay() {
  toast.dismiss()
  applyThemeDom({
    mode: defaults.color_mode,
    dark: defaults.color_mode === "system"
      ? typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches
      : defaults.color_mode === "dark",
    accent: defaults.accent, theme: defaults.theme, colorTheme: null,
    title: defaults.brand_title, icon: defaults.brand_icon,
  })
}
