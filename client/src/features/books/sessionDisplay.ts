import { toast } from "sonner"
import { applyThemeDom } from "@/lib/bootCache"
import { defaultPreferences as defaults } from "@/lib/utils"

export function resetSessionDisplay() {
  toast.dismiss()
  applyThemeDom({
    dark: defaults.color_mode === "dark", accent: defaults.accent, theme: defaults.theme,
    title: defaults.brand_title, icon: defaults.brand_icon,
  })
}
