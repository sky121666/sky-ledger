import { useRef } from "react"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { ChevronDown, Eye, EyeOff, Moon, Plus, Settings, Sun } from "lucide-react"
import { Link, NavLink, useLocation } from "react-router-dom"
import { BrandMark, SlidingPill, useSlidingPill } from "@/components/bento"
import { useApp } from "@/core"
const links = { "/": "首页", "/ledger": "明细", "/accounts": "账户", "/analytics": "统计", "/budgets": "预算" }
const more: Record<string, string> = { "/liabilities": "负债借贷", "/inventory": "物品药箱", "/settings": "设置外观" }
export function Navigation({ dark }: { dark: boolean }) {
  const { prefs, update, quick } = useApp()
  const { pathname } = useLocation()
  const navRef = useRef<HTMLElement>(null)
  const active = pathname === "/inventory" ? "物品" : more[pathname]
  const pill = useSlidingPill(navRef, pathname + ":" + (active || "") + ":" + prefs.nav_mode)
  return (
    <div className="bar-wrap">
      <div className="bar">
        <Link to="/" className="brand-link">
          <BrandMark />
        </Link>
        <nav ref={navRef} aria-label="主导航">
          <SlidingPill rect={pill} />
          {Object.entries(links).map(([path, name], i) => (
            <NavLink key={path} to={path} end={path === "/"} className={i >= 3 ? "desktop" : i === 2 ? "afterQuick" : ""}>
              {name}
            </NavLink>
          ))}
          <button aria-label="记一笔" className="mobile primary" onClick={quick}>
            <Plus />
          </button>
          <Menu.Root>
            <Menu.Trigger className={more[pathname] ? "active" : ""}>
              更多{active && <span> · {active}</span>}
              <ChevronDown size={15} />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="menu glass" sideOffset={10}>
                {Object.entries({ ...links, ...more })
                  .slice(3)
                  .map(([path, name], i) => (
                    <Menu.Item asChild key={path}>
                      <Link to={path} className={i < 2 ? "mobile" : ""}>
                        {name}
                      </Link>
                    </Menu.Item>
                  ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </nav>
        <div className="tools">
          <button
            className="icon-btn"
            aria-label={prefs.hide_amounts ? "显示金额" : "隐藏金额"}
            onClick={() => update({ hide_amounts: !prefs.hide_amounts })}
          >
            {prefs.hide_amounts ? <EyeOff /> : <Eye />}
          </button>
          <button
            className="icon-btn"
            aria-label="切换明暗"
            onClick={() => update({ color_mode: dark ? "light" : "dark" })}
          >
            {dark ? <Sun /> : <Moon />}
          </button>
          <Link className="icon-btn desktop" aria-label="设置与外观" to="/settings">
            <Settings />
          </Link>
          <button className="primary desktop" title="⌘K" onClick={quick}>
            <Plus />
            记一笔
          </button>
        </div>
      </div>
    </div>
  )
}
