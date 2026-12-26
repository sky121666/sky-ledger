import { useInRouterContext } from "react-router-dom"
import { InstallmentsTool, LiabilitiesTool } from "./LiabilityViews"

export function Liabilities() {
  return useInRouterContext() ? <LiabilitiesTool /> : <InstallmentsTool />
}
