import { Navigate, useInRouterContext, useLocation, useSearchParams } from "react-router-dom"
import { InstallmentsTool } from "./LiabilityViews"

function LiabilityRedirect() {
  const { search } = useLocation()
  const [params] = useSearchParams()
  const lending = params.get("intent") === "lending" || params.get("tab") === "lendings"
  const pathname = lending ? "/tools/lendings" : "/tools/installments"
  return <Navigate to={{ pathname, search }} replace />
}

export function Liabilities() {
  return useInRouterContext() ? <LiabilityRedirect /> : <InstallmentsTool />
}
