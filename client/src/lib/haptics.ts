const patterns = { light: 8, medium: 14, success: [10, 24, 14] }

export function hapticTap(style: "light" | "medium" | "success" = "light"): void {
  if (typeof window === "undefined") return
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return
    navigator.vibrate?.(patterns[style])
  } catch {
    // Embedded browsers may expose vibration but disallow its use.
  }
}
