import type { ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/AppShell'
import { useAuth } from '@/lib/auth'
import { hasRole } from '@/lib/roles'
import type { Role } from '@/lib/api'
import { AccountPage } from '@/pages/Account'
import { AdpItemsPage } from '@/pages/AdpItems'
import { AuditPage } from '@/pages/Audit'
import { CasesPage } from '@/pages/Cases'
import { CodesPage } from '@/pages/Codes'
import { ComingSoonPage } from '@/pages/ComingSoon'
import { FundsPage } from '@/pages/Funds'
import { FundRulesPage } from '@/pages/FundRules'
import { HomePage } from '@/pages/Home'
import { LoginPage } from '@/pages/Login'
import { MonthlyPage } from '@/pages/Monthly'
import { PreSubmitPage } from '@/pages/PreSubmit'
import { RepIssuesPage } from '@/pages/RepIssues'
import { RepUploadPage } from '@/pages/RepUpload'
import { SchemesPage } from '@/pages/Schemes'
import { UnsentPage } from '@/pages/Unsent'
import { UsagePage } from '@/pages/Usage'
import { UsersPage } from '@/pages/Users'

/** ไม่มีสิทธิ์ → กลับหน้าแรก "ก่อน" ยิง API (เป็นแค่ UX — back-end ตรวจสิทธิ์เองเสมอ) */
function Gate({ minRole, children }: { minRole: Role; children: ReactNode }) {
  const { user } = useAuth()
  return hasRole(user?.role, minRole) ? <>{children}</> : <Navigate to="/" replace />
}

/** หน้าจัดการผู้ใช้: เฉพาะผู้ที่ back-end ระบุว่าจัดการผู้ใช้ได้ (ไม่ใช่แอดมินทุกคน) */
function ManagerGate({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  return user?.can_manage_users ? <>{children}</> : <Navigate to="/" replace />
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AppShell />}>
        <Route index element={<HomePage />} />
        <Route path="cases" element={<Gate minRole="staff"><CasesPage /></Gate>} />
        <Route path="codes" element={<CodesPage />} />
        <Route path="fund-rules" element={<FundRulesPage />} />
        <Route path="funds" element={<FundsPage />} />
        <Route path="rep-upload" element={<Gate minRole="staff"><RepUploadPage /></Gate>} />
        <Route path="rep-issues" element={<Gate minRole="staff"><RepIssuesPage /></Gate>} />
        <Route path="monthly" element={<Gate minRole="viewer"><MonthlyPage /></Gate>} />
        <Route path="unsent" element={<Gate minRole="viewer"><UnsentPage /></Gate>} />
        <Route path="pre-submit" element={<Gate minRole="staff"><PreSubmitPage /></Gate>} />
        <Route path="schemes" element={<Gate minRole="staff"><SchemesPage /></Gate>} />
        <Route path="adp-items" element={<Gate minRole="staff"><AdpItemsPage /></Gate>} />
        <Route path="users" element={<ManagerGate><UsersPage /></ManagerGate>} />
        <Route path="usage" element={<Gate minRole="superadmin"><UsagePage /></Gate>} />
        <Route path="audit" element={<Gate minRole="admin"><AuditPage /></Gate>} />
        <Route path="account" element={<AccountPage />} />
        <Route path=":section" element={<ComingSoonPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
