import { Link } from 'react-router-dom'
import { GroupedBarChart, type GroupDatum, type Series } from '@/components/GroupedBarChart'
import { HBarChart, type HBarRow } from '@/components/HBarChart'
import { COLOR_A, COLOR_B, monthLong, monthShort } from '@/components/MonthlyCharts'
import { IconArrowRight } from '@/components/icons'
import type { FundSummary, MonthlyMonth, PreAudit, UnsentSummary } from '@/lib/api'
import { formatBaht } from '@/lib/format'
import { GROUP_HINT, GROUP_ORDER } from '@/pages/Funds'

const n = (v: number) => v.toLocaleString('th-TH')
const pct1 = (v: number) => `${v.toLocaleString('th-TH', { maximumFractionDigits: 1 })}%`

/**
 * สีสถานะเคส (แท่งซ้อน) — เรียงจากล่างขึ้นบน: ผ่าน · จ่าย 0 บางรายการ · ติด C · DENY · ยังไม่มีผล
 * คู่ที่อยู่ติดกันต่างทั้งเฉดและความสว่าง (เขียวอ่อน/ฟ้า/ส้ม/แดงเข้ม/เทาอ่อน) เพื่อให้แยกได้แม้ตาบอดสี · ค่าจริงอยู่ใน tooltip เสมอ
 */
const STATUS_SERIES: Series[] = [
  { key: 'passed', label: 'ผ่าน', color: '#32D583' },
  { key: 'partial', label: 'จ่าย 0 บางรายการ', color: '#2E90FA' },
  { key: 'error', label: 'ติดรหัส C', color: '#F79009' },
  { key: 'denied', label: 'ถูก DENY', color: '#B42318' },
  { key: 'pending', label: 'ยังไม่มีผล REP', color: '#D0D5DD' },
]
const LEVEL_COLOR = { block: '#B42318', warn: '#F79009' }
const ERR_COLOR = { c: '#F79009', deny: '#B42318', other: '#98A2B3' }

const AGING: { key: keyof UnsentSummary['aging']; label: string }[] = [
  { key: 'd15', label: '≤ 15 วัน' },
  { key: 'd30', label: '16–30 วัน' },
  { key: 'd60', label: '31–60 วัน' },
  { key: 'd90', label: '61–90 วัน' },
  { key: 'older', label: 'เกิน 90 วัน' },
]

function CardLink({ to, children }: { to: string; children: string }) {
  return (
    <Link to={to} className="info-card__link dash-card__more">
      {children}
      <IconArrowRight />
    </Link>
  )
}

interface Props {
  fy: number
  months: MonthlyMonth[]
  unsent?: UnsentSummary
  audit?: PreAudit
  rep?: FundSummary
  isStaff: boolean
}

/** กราฟวิเคราะห์เพิ่มเติมบนหน้าแรก — ใช้ข้อมูลที่หน้าแรกโหลดอยู่แล้วทั้งหมด (ยอดรวมเท่านั้น ไม่มีข้อมูลระบุตัวผู้ป่วย) */
export function DashInsights({ fy, months, unsent, audit, rep, isStaff }: Props) {
  // E: สถานะเคสรายเดือน
  const hasStatus = months.some((m) => m.status)
  const statusData: GroupDatum[] = months.map((m) => {
    const st = m.status ?? { pending: 0, passed: 0, partial: 0, denied: 0, error: 0 }
    return {
      label: monthShort(m.month),
      values: st as Record<string, number>,
      title:
        m.days_elapsed === 0
          ? `${monthLong(m.month)} (ยังไม่ถึง)`
          : `${monthLong(m.month)} · ${n(m.visits)} เคส\n${STATUS_SERIES.map((s) => `${s.label} ${n(st[s.key as keyof typeof st] ?? 0)}`).join('\n')}`,
      future: m.days_elapsed === 0,
    }
  })

  // D: อัตราได้รับชดเชย ÷ ยอดส่งเบิก (เฉพาะเคสที่มีผล REP)
  const rateData: GroupDatum[] = months.map((m) => {
    const rate = m.rep_claim > 0 ? (m.rep_paid / m.rep_claim) * 100 : 0
    return {
      label: monthShort(m.month),
      values: { r: Math.round(rate * 10) / 10 },
      title:
        m.days_elapsed === 0
          ? `${monthLong(m.month)} (ยังไม่ถึง)`
          : m.rep_claim > 0
            ? `${monthLong(m.month)}\nได้รับ ${pct1(rate)} ของยอดที่ส่งเบิก\nส่งเบิก ${formatBaht(m.rep_claim)} · ได้รับ ${formatBaht(m.rep_paid)} บาท`
            : `${monthLong(m.month)}\nยังไม่มีผล REP`,
      future: m.days_elapsed === 0 || m.rep_claim <= 0,
    }
  })
  const anyRate = months.some((m) => m.rep_claim > 0)
  const yearRate = (() => {
    const c = months.reduce((a, m) => a + m.rep_claim, 0)
    return c > 0 ? (months.reduce((a, m) => a + m.rep_paid, 0) / c) * 100 : null
  })()

  // A: อายุเคสที่ยังไม่มีผล REP
  const agingRows: HBarRow[] = unsent
    ? AGING.map((a) => {
        const v = unsent.aging[a.key]
        return { key: a.key, label: a.label, values: { amount: v.amount }, valueText: <>{formatBaht(v.amount)} <span className="muted">· {n(v.cases)} เคส</span></> }
      })
    : []
  const agingTotal = unsent ? AGING.reduce((s, a) => s + unsent.aging[a.key].amount, 0) : 0

  // B: กฎตรวจก่อนส่งที่เจอบ่อย 5 อันดับ (7 วันล่าสุด)
  const ruleRows: HBarRow[] = (audit?.rules ?? [])
    .filter((r) => r.cases > 0)
    .sort((x, y) => y.cases - x.cases || y.amount - x.amount)
    .slice(0, 5)
    .map((r) => ({
      key: r.code,
      label: (
        <>
          <span className="mono">{r.code}</span> {r.name}
        </>
      ),
      values: { cases: r.cases },
      valueText: (
        <>
          {n(r.cases)} เคส <span className="muted">· {r.level === 'warn' ? 'ควรตรวจ' : 'ห้ามส่ง'}</span>
        </>
      ),
      color: LEVEL_COLOR[r.level === 'warn' ? 'warn' : 'block'],
    }))

  // C: รายกลุ่มกองทุนจาก REP
  const groupKeys = rep ? [...GROUP_ORDER, ...Object.keys(rep.groups).filter((g) => !GROUP_ORDER.includes(g))] : []
  const fundRows: HBarRow[] = rep
    ? groupKeys
        .map((g) => ({ g, v: rep.groups[g] ?? { claim: 0, paid: 0 } }))
        .filter((x) => x.v.claim > 0 || x.v.paid > 0)
        .sort((x, y) => y.v.claim - x.v.claim)
        .map(({ g, v }) => ({
          key: g,
          label: g,
          sub: GROUP_HINT[g],
          values: { claim: v.claim, paid: v.paid },
          valueText: (
            <>
              ได้ {formatBaht(v.paid)}
              <br />
              <span className="muted">ส่ง {formatBaht(v.claim)}{v.claim > 0 ? ` · ${pct1((v.paid / v.claim) * 100)}` : ''}</span>
            </>
          ),
        }))
    : []
  const FUND_SERIES: Series[] = [
    { key: 'claim', label: 'ส่งเบิก (ตาม REP)', color: COLOR_A },
    { key: 'paid', label: 'ได้รับชดเชย', color: COLOR_B },
  ]

  // F: รหัส C / DENY ที่เจอบ่อย
  const errRows: HBarRow[] = (rep?.top_errors ?? []).map((e) => ({
    key: `${e.class}-${e.code}`,
    label: (
      <>
        <span className="mono">{e.code}</span> <span className="muted">{e.class === 'deny' ? 'DENY' : e.class === 'c' ? 'C' : ''}</span>
      </>
    ),
    sub: e.description || undefined,
    values: { count: e.count },
    valueText: `${n(e.count)} รายการ`,
    color: ERR_COLOR[(e.class as keyof typeof ERR_COLOR) in ERR_COLOR ? (e.class as keyof typeof ERR_COLOR) : 'other'],
  }))

  return (
    <section aria-labelledby="h-insights" className="stack">
      <h2 id="h-insights" className="dash-h">วิเคราะห์การเบิก · ปีงบ {fy}</h2>
      <div className="dash-charts">
        <section className="card stack" aria-label="สถานะเคสรายเดือน">
          <div className="card__head">
            <h2>สถานะเคสรายเดือน (เคส)</h2>
            {isStaff && <CardLink to="/cases">รายการเคส</CardLink>}
          </div>
          {hasStatus ? (
            <GroupedBarChart series={STATUS_SERIES} data={statusData} stacked ariaLabel={`สถานะเคสรายเดือน ปีงบ ${fy}`} height={150} formatTick={(v) => v.toLocaleString('th-TH')} />
          ) : (
            <p className="muted">ต้องอัปเดตเซิร์ฟเวอร์ (back-end) ก่อน จึงจะแสดงกราฟนี้ได้</p>
          )}
        </section>

        <section className="card stack" aria-label="อัตราได้รับชดเชยรายเดือน">
          <div className="card__head">
            <h2>ได้รับชดเชยกี่ % ของยอดที่ส่งเบิก</h2>
            <CardLink to="/monthly">รายเดือน</CardLink>
          </div>
          {anyRate ? (
            <>
              <p className="muted dash-card__note">ทั้งปีงบ {yearRate === null ? '—' : pct1(yearRate)} · เฉพาะเคสที่มีผล REP · เดือนที่ยังไม่มีผลเว้นว่าง</p>
              <GroupedBarChart
                series={[{ key: 'r', label: 'ได้รับ ÷ ส่งเบิก', color: COLOR_A }]}
                data={rateData}
                ariaLabel={`อัตราได้รับชดเชยรายเดือน ปีงบ ${fy}`}
                height={130}
                formatTick={(v) => `${v.toLocaleString('th-TH')}%`}
              />
            </>
          ) : (
            <p className="muted">ยังไม่มีผล REP ที่จับคู่กับเคสในปีงบนี้</p>
          )}
        </section>

        {unsent && (
          <section className="card stack" aria-label="อายุของเคสที่ยังไม่มีผล REP">
            <div className="card__head">
              <h2>เงินที่ยังไม่มีผล REP ค้างมานานแค่ไหน (บาท)</h2>
              <CardLink to="/unsent">เคสค้าง</CardLink>
            </div>
            {agingTotal > 0 ? (
              <HBarChart series={[{ key: 'amount', label: 'ยอดเรียกเก็บกับสิทธิ', color: COLOR_A }]} rows={agingRows} ariaLabel="ยอดที่ยังไม่มีผล REP แยกตามอายุเคส" />
            ) : (
              <p className="muted">ไม่มียอดค้างที่ยังไม่มีผล REP</p>
            )}
          </section>
        )}

        {isStaff && audit && (
          <section className="card stack" aria-label="กฎตรวจก่อนส่งที่เจอบ่อย">
            <div className="card__head">
              <h2>ปัญหาที่ต้องแก้บ่อยสุด (7 วันล่าสุด)</h2>
              <CardLink to="/pre-submit">ตรวจก่อนส่ง</CardLink>
            </div>
            {ruleRows.length > 0 ? (
              <HBarChart
                series={[{ key: 'cases', label: 'เคส', color: LEVEL_COLOR.block }]}
                rows={ruleRows}
                ariaLabel="กฎตรวจก่อนส่งที่มีเคสไม่ผ่านมากที่สุด 5 อันดับ"
                legend={[
                  { label: 'ห้ามส่ง', color: LEVEL_COLOR.block },
                  { label: 'ควรตรวจ', color: LEVEL_COLOR.warn },
                ]}
              />
            ) : (
              <p className="muted">ไม่มีเคสติดกฎตรวจก่อนส่งใน 7 วันล่าสุด</p>
            )}
          </section>
        )}

        {rep && (
          <section className="card stack" aria-label="ยอดรายกลุ่มกองทุนจาก REP">
            <div className="card__head">
              <h2>ส่งเบิกเทียบได้รับ รายกลุ่มกองทุน (บาท){rep.fy !== fy ? ` · ปีงบ ${rep.fy}` : ''}</h2>
              <CardLink to="/funds">ผลรายกองทุน</CardLink>
            </div>
            {fundRows.length > 0 ? (
              <HBarChart series={FUND_SERIES} rows={fundRows} ariaLabel={`ยอดส่งเบิกและได้รับชดเชยรายกลุ่มกองทุน ปีงบ ${fy}`} />
            ) : (
              <p className="muted">ยังไม่มีไฟล์ REP ของปีงบนี้</p>
            )}
          </section>
        )}

        {rep && (
          <section className="card stack" aria-label="รหัส C และ DENY ที่เจอบ่อย">
            <div className="card__head">
              <h2>รหัส C / DENY ที่เจอบ่อยสุด{rep.fy !== fy ? ` · ปีงบ ${rep.fy}` : ''}</h2>
              {isStaff && <CardLink to="/rep-issues">เคสที่ติดจาก REP</CardLink>}
            </div>
            {errRows.length > 0 ? (
              <HBarChart
                series={[{ key: 'count', label: 'รายการ', color: ERR_COLOR.c }]}
                rows={errRows}
                ariaLabel={`รหัส C และ DENY ที่เจอบ่อยที่สุด ปีงบ ${fy}`}
                legend={[
                  { label: 'ติดรหัส C', color: ERR_COLOR.c },
                  { label: 'ถูก DENY', color: ERR_COLOR.deny },
                ]}
              />
            ) : (
              <p className="muted">{rep.files.length > 0 ? 'ไม่พบรหัส C / DENY ในไฟล์ REP ปีงบนี้' : 'ยังไม่มีไฟล์ REP ของปีงบนี้'}</p>
            )}
          </section>
        )}
      </div>
    </section>
  )
}
