import { Link, Navigate, useParams } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { hasRole } from '@/lib/roles'
import { findMenuItem } from '@/menu'

/** หน้าของเมนูที่ยังไม่พร้อม: บอกว่าทำอะไรได้และจะมาในรุ่นไหน (ตาม doc/DEV-PLAN.md) */
export function ComingSoonPage() {
  const { section = '' } = useParams()
  const { user } = useAuth()
  const item = findMenuItem(section)
  // เมนูที่ไม่รู้จัก หรือบทบาทนี้ไม่เห็นในเมนู → กลับหน้าแรก
  if (!item || !hasRole(user?.role, item.minRole)) return <Navigate to="/" replace />

  return (
    <div className="stack">
      <header className="section-head">
        <p className="section-head__eyebrow">กำลังพัฒนา</p>
        <h1>{item.label}</h1>
      </header>
      <div className="empty-card">
        <span className="empty-card__icon">
          <item.icon />
        </span>
        <h2 className="empty-card__title">หน้านี้ยังไม่เปิดใช้งาน</h2>
        <p>{item.desc}</p>
        {item.release && (
          <p>
            กำหนดเปิดใช้: <strong>{item.release}</strong>
          </p>
        )}
        <p className="muted">
          แผนทั้งหมดอยู่ในเอกสาร doc/DEV-PLAN.md · <Link to="/">กลับหน้าแรก</Link>
        </p>
      </div>
    </div>
  )
}
