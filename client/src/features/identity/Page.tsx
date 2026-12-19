import { api, native, server, connect } from "@/platform/bridge"
import { Editor, BrandMark, BentoCard } from "@/components/bento"
import { client } from "@/core"
export function Connection() {
  return native ? (
    <Editor fields={[["url", "服务器地址", "url", server()]]} label="连接服务器" submit={(d) => connect(d.url)} />
  ) : null
}
export function Identity({ initialized }: { initialized?: boolean }) {
  return (
    <main className="auth">
      <BrandMark />
      <BentoCard title={initialized === undefined ? "连接账本" : initialized ? "登录" : "创建个人账本"}>
        {initialized !== undefined ? (
          <Editor
            fields={[
              ["username", "用户名"],
              ["password", "密码（至少 6 位）", "password"],
            ]}
            label={initialized ? "登录" : "初始化"}
            submit={async (d) => {
              const result = await api(initialized ? "auth/login" : "auth/init", "POST", d)
              if (native) sessionStorage.setItem("token", result.token)
              await client.invalidateQueries()
            }}
          />
        ) : (
          <button onClick={() => client.invalidateQueries()}>重新连接</button>
        )}
        <Connection />
      </BentoCard>
    </main>
  )
}
