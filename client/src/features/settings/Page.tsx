import { useState } from "react"
import { PanelLeft } from "lucide-react"
import { useApp, save, run, defaults } from "@/core"
import { BentoCard, BentoGrid, PageTopBar, SegmentedSwitch, Editor } from "@/components/bento"
import { Layout } from "@/features/workspace"
import { Connection } from "@/features/identity"
import { api, download, mobile, unlock, syncWidgetBundle } from "@/platform/bridge"
import { Manager } from "./Managers"
const groups = [
  ["theme", "背景", { stone: "暖灰", zinc: "冷灰" }],
  ["color_mode", "显示", { light: "浅色", dark: "深色", system: "系统" }],
  ["accent", "主色", { emerald: "翡翠", indigo: "靛蓝", mono: "单色" }],
  ["brand_mode", "品牌", { both: "图标和文字", icon: "图标", text: "文字" }],
  ["nav_mode", "导航", { top: "顶部", rail: "侧栏" }],
] as [keyof typeof defaults, string, Record<string, string>][]
export function Settings() {
  const { prefs: p, update } = useApp(),
    [bio, set] = useState(localStorage.bio === "on")
  return (
    <>
      <PageTopBar title="设置与外观">
        <button
          onClick={() =>
            run(async () => {
              await api("auth/logout", "POST")
              sessionStorage.removeItem("token")
              await syncWidgetBundle(null)
              location.reload()
            })
          }
        >
          退出登录
        </button>
      </PageTopBar>
      <BentoGrid>
        <BentoCard title="外观" span={7}>
          {groups.slice(0, 4).map(([k, name, items]) => (
            <header className="setting-row" key={k}>
              <b>{name}</b>
              <SegmentedSwitch value={String(p[k])} items={items} onChange={(v) => update({ [k]: v })} />
            </header>
          ))}
          <label>
            名称
            <input
              maxLength={24}
              value={p.brand_title}
              onChange={(e) => update({ brand_title: e.target.value.slice(0, 24) || "个人账本" })}
            />
          </label>
        </BentoCard>
        <BentoCard span={5} title="导航与首页">
          <header className="setting-row">
            <span className="setting-label">
              <PanelLeft />
              <b>导航</b>
            </span>
            <SegmentedSwitch items={groups[4][2]} value={p.nav_mode} onChange={(nav_mode) => update({ nav_mode })} />
          </header>
          <Layout />
          <label className="mt-3">
            <input
              type="checkbox"
              checked={p.hide_amounts}
              onChange={(e) => update({ hide_amounts: e.target.checked })}
            />
            隐藏金额
          </label>
        </BentoCard>
        <Manager />
        <Manager ai />
        <BentoCard span={6} title="备份与恢复">
          <button onClick={() => run(() => download("backup/export", "ledger.json"))}>导出 JSON 备份</button>
          <label>
            从 JSON 恢复
            <input
              type="file"
              accept=".json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file)
                  run(async () => {
                    const data = JSON.parse(await file.text())
                    if (data.format !== "personal-ledger-v2" || data.schema_version !== 1)
                      throw Error("备份格式或版本不匹配")
                    if (!confirm("恢复将替换全部账务数据，确认继续？")) return "已取消"
                    await api("backup/restore", "POST", file)
                    location.reload()
                  })
              }}
            />
          </label>
        </BentoCard>
        <BentoCard span={6} title="安全与连接">
          <Connection />
          {mobile && (
            <button
              aria-pressed={bio}
              onClick={() =>
                run(async () => {
                  if (!(await unlock())) throw Error("验证失败")
                  localStorage.bio = bio ? "off" : "on"
                  set(!bio)
                })
              }
            >
              生物识别 · {bio ? "已开启" : "已关闭"}
            </button>
          )}
          <Editor
            fields={[
              ["current_password", "当前密码", "password"],
              ["new_password", "新密码", "password"],
            ]}
            label="修改密码"
            submit={(v) => save("auth/password", v)}
          />
        </BentoCard>
      </BentoGrid>
    </>
  )
}
