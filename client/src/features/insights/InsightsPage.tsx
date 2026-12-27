import { BentoGrid, PageTopBar } from "@/components/bento"
import { AskLedger } from "./AskLedger"

export function AskTool() {
  return <>
    <PageTopBar title="智能查账" />
    <BentoGrid><AskLedger /></BentoGrid>
  </>
}
