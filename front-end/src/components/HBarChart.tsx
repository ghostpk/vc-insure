import type { ReactNode } from 'react'
import type { Series } from '@/components/GroupedBarChart'

export interface HBarRow {
  key: string
  /** ชื่อแถว (ข้อความหลัก) */
  label: ReactNode
  /** คำอธิบายใต้ชื่อ (ไม่บังคับ) */
  sub?: ReactNode
  /** ค่าของแต่ละชุด ตาม key ของ Series */
  values: Record<string, number>
  /** ค่าที่อ่านได้ตรง แสดงท้ายแถวเสมอ (ไม่พึ่งความยาวแท่ง/สี) */
  valueText: ReactNode
  /** สีเฉพาะแถว (กรณีชุดเดียวแต่แยกระดับ เช่น ห้ามส่ง/ควรตรวจ) — ต้องมี legend บอกความหมาย */
  color?: string
}

interface Props {
  series: Series[]
  rows: HBarRow[]
  ariaLabel: string
  /** legend เพิ่มเติมเมื่อสีมาจากแถว (color) ไม่ใช่จากชุด */
  legend?: { label: string; color: string }[]
}

/**
 * กราฟแท่งแนวนอน (จัดอันดับ/เทียบหมวด) — ป้ายชื่ออยู่ซ้าย ค่าเป็นตัวเลขอยู่ขวาของทุกแถว
 * ไม่ต้องมี tooltip เพราะค่าทุกแถวแสดงเป็นข้อความอยู่แล้ว (อ่านได้ด้วยโปรแกรมอ่านหน้าจอเป็นรายการ)
 */
export function HBarChart({ series, rows, ariaLabel, legend }: Props) {
  const max = Math.max(1, ...rows.flatMap((r) => series.map((s) => r.values[s.key] ?? 0)))
  const items = legend ?? (series.length > 1 ? series.map((s) => ({ label: s.label, color: s.color })) : [])
  return (
    <div className="hbc">
      {items.length > 0 && (
        <ul className="gbar__legend">
          {items.map((s) => (
            <li key={s.label}>
              <span className="gbar__swatch" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <ul className="hbc__list" aria-label={ariaLabel}>
        {rows.map((r) => (
          <li key={r.key} className="hbc__row">
            <div className="hbc__label">
              <span className="hbc__name">{r.label}</span>
              {r.sub && <span className="hbc__sub">{r.sub}</span>}
            </div>
            <div className="hbc__bars" aria-hidden="true">
              {series.map((s) => {
                const v = r.values[s.key] ?? 0
                return <span key={s.key} className={`hbc__bar${v === 0 ? ' hbc__bar--zero' : ''}`} style={{ width: `${(v / max) * 100}%`, background: v === 0 ? undefined : (r.color ?? s.color) }} />
              })}
            </div>
            <div className="hbc__value">{r.valueText}</div>
          </li>
        ))}
      </ul>
    </div>
  )
}
