// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { SnapshotTimeMachineCard } from "./SnapshotTimeMachineCard"
import * as snapshotApi from "./snapshotApi"

vi.mock("@/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core")>()
  return { ...actual, notify: vi.fn() }
})

function renderCard() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <SnapshotTimeMachineCard />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("SnapshotTimeMachineCard", () => {
  it("hides card when backend reports supported=false", async () => {
    vi.spyOn(snapshotApi, "fetchLocalSnapshots").mockResolvedValue({ supported: false, items: [] })
    const { container } = renderCard()
    await waitFor(() => expect(snapshotApi.fetchLocalSnapshots).toHaveBeenCalledTimes(1))
    expect(container.textContent).toBe("")
  })

  it("creates, deletes, and uses inline 2-step confirm for restore", async () => {
    const sample = {
      id: "snap-20261227T070000000Z-manual",
      reason: "manual",
      size_bytes: 20480,
      created_at: "2026-12-27T07:00:00Z",
    }
    const fetchSpy = vi.spyOn(snapshotApi, "fetchLocalSnapshots").mockResolvedValue({
      supported: true,
      items: [sample],
    })
    const createSpy = vi.spyOn(snapshotApi, "createLocalSnapshot").mockResolvedValue({
      id: "snap-20261227T070500000Z-manual",
      reason: "manual",
      size_bytes: 24576,
      created_at: "2026-12-27T07:05:00Z",
    })
    const restoreSpy = vi.spyOn(snapshotApi, "restoreLocalSnapshot").mockResolvedValue({
      ok: true,
      restored: sample,
      safety_snapshot: {
        id: "snap-20261227T070600000Z-pre-restore",
        reason: "pre-restore",
        size_bytes: 24576,
        created_at: "2026-12-27T07:06:00Z",
      },
    })
    const deleteSpy = vi.spyOn(snapshotApi, "deleteLocalSnapshot").mockResolvedValue({ ok: true })

    renderCard()
    expect(await screen.findByText("本地时光机")).toBeTruthy()
    expect(screen.getByText("手动快照")).toBeTruthy()
    expect(screen.getByText("20.0 KB")).toBeTruthy()

    // Create snapshot
    fireEvent.click(screen.getByRole("button", { name: "立即快照" }))
    await waitFor(() => expect(createSpy).toHaveBeenCalledWith("manual"))

    // Inline 2-step restore confirm: cancel first, then confirm
    fireEvent.click(screen.getByRole("button", { name: "回滚" }))
    expect(screen.getByText("回滚前将自动创建保护快照，确认恢复此节点？")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "取消" }))
    expect(screen.queryByText("确认回滚")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "回滚" }))
    fireEvent.click(screen.getByRole("button", { name: "确认回滚" }))
    await waitFor(() => expect(restoreSpy).toHaveBeenCalledWith(sample.id))
    expect(await screen.findByRole("status")).toBeTruthy()

    // Delete snapshot
    fireEvent.click(screen.getByRole("button", { name: `删除快照 ${sample.id}` }))
    await waitFor(() => expect(deleteSpy).toHaveBeenCalledWith(sample.id))
    expect(fetchSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})
