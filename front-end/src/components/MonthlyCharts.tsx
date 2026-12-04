import { GroupedBarChart, type GroupDatum, type Series } from '@/components/GroupedBarChart'
import type { MonthlyMonth } from '@/lib/api'
import { formatBaht } from '@/lib/format'
import { MONTHS_FULL, MONTHS_SHORT } from '@/lib/thaiDate'

const n = (v: number) => v.toLocaleString('th-TH')

/** สีชุดข้อมูล: เขียวเข้มของธีม กับส้มอิฐ — ต่างเฉดและต่างความสว่าง · ค่าจริงอยู่ในตาราง/tooltip เสมอ */
export const COLOR_A = '#00464F'
export const COLOR_B = '#B54708'

export const MONEY_SERIES: Series[] = [
  { key: 'expected', label: 'ควรเบิก (เรียกเก็บกับสิทธิตามข้อมูล รพ.)', color: COLOR_A },
  { key: 'rep_paid', label: 'ได้รับชดเชยแล้ว (ตาม REP)', color: COLOR_B },
]

export function monthShort(ym: string): string {
  return MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]
}
export function monthLong(ym: string): string {
  return `${MONTHS_FULL[Number(ym.slice(5, 7)) - 1]} ${Number(ym.slice(0, 4)) + 543}`
}

/** กราฟรายเดือนของปีงบแบบอ่านอย่างเดียว (หน้าแรก): ผู้ใช้บริการ + ควรเบิกเทียบที่ได้รับ */
export function MonthlyCharts({ months, fy, height = 150 }: { months: MonthlyMonth[]; fy: number; height?: number }) {
  const users: Series[] = [{ key: 'v', label: 'ครั้งที่รับบริการ', color: COLOR_A }]
  const userData: GroupDatum[] = months.map((m) => ({
    label: monthShort(m.month),
    values: { v: m.visits },
    title: m.days_elapsed === 0 ? `${monthLong(m.month)} (ยังไม่ถึง)` : `${monthLong(m.month)}\nครั้งที่รับบริการ ${n(m.visits)} · ผู้ป่วย ${n(m.patients)} คน`,
    future: m.days_elapsed === 0,
  }))
  const moneyData: GroupDatum[] = months.map((m) => ({
    label: monthShort(m.month),
    values: { expected: m.expected, rep_paid: m.rep_paid },
    title:
      m.days_elapsed === 0
        ? `${monthLong(m.month)} (ยังไม่ถึง)`
        : `${monthLong(m.month)}\nควรเบิก ${formatBaht(m.expected)} บาท\nส่งเบิกใน REP ${formatBaht(m.rep_claim)} บาท\nได้รับชดเชย ${formatBaht(m.rep_paid)} บาท`,
    future: m.days_elapsed === 0,
  }))
  return (
    <div className="dash-charts">
      <section className="card stack" aria-label="ผู้ใช้บริการรายเดือน">
        <h2>ผู้ใช้บริการรายเดือน (ครั้ง) · ปีงบ {fy}</h2>
        <GroupedBarChart series={users} data={userData} ariaLabel={`ครั้งที่รับบริการรายเดือน ปีงบ ${fy}`} height={height} formatTick={(v) => v.toLocaleString('th-TH')} />
      </section>
      <section className="card stack" aria-label="ยอดที่ควรเบิกเทียบกับที่ได้รับ">
        <h2>ยอดที่ควรเบิก เทียบกับที่ได้รับชดเชย (บาท)</h2>
        <GroupedBarChart series={MONEY_SERIES} data={moneyData} ariaLabel={`ยอดที่ควรเบิกเทียบกับที่ได้รับชดเชยรายเดือน ปีงบ ${fy}`} height={height} />
      </section>
    </div>
  )
}
