import { Download, Ellipsis, FileSpreadsheet, ListChecks } from "lucide-react"
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui"
import { notify } from "@/core"
import { exportError, notifyExport } from "@/lib/exportReceipt"
import { LedgerMenuItems } from "@/tools/Shortcuts"
import { exportLedgerCsv, type LedgerFilters } from "./api"

export function LedgerTopMenu({
  selectionMode,
  onToggleBatch,
  onOpenCsv,
  queryFilters,
}: {
  selectionMode: boolean
  onToggleBatch: () => void
  onOpenCsv: () => void
  queryFilters: LedgerFilters
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="soft" size="sm" aria-label="工具" title="工具" className="h-9 w-9 rounded-[var(--radius-slot)] p-0 max-md:size-10">
          <Ellipsis size={16} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto">
        <DropdownMenuItem onSelect={onToggleBatch}>
          <ListChecks size={15} strokeWidth={1.75} className="opacity-75" />
          <span>{selectionMode ? "退出批量选择" : "批量选择"}</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={onOpenCsv}>
          <FileSpreadsheet size={15} className="opacity-75" />
          <span>导入微信 / 支付宝 / CSV</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => {
          void exportLedgerCsv(queryFilters).then((status) => notifyExport(status, "流水 CSV"))
            .catch((error) => notify("导出流水失败，" + exportError(error)))
        }}>
          <Download size={15} strokeWidth={1.75} className="opacity-75" />
          <span>导出当前筛选 CSV</span>
        </DropdownMenuItem>
        <LedgerMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
