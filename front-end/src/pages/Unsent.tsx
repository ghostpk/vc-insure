import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ThaiDatePicker } from '@/components/ThaiDatePicker'
import { api, ApiError, type UnsentSummary } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatBaht, formatDate, formatDateTime } from '@/lib/format'
import { hasRole } from '@/lib/roles'
import { MONTHS_SHORT } from '@/lib/thaiDate'
import { fundGroupLabel } from '@/pages/Cases'

const AGING: { key: keyof UnsentSummary['aging']; label: string }[] = [
  { key: 'd15', label: '≤ 15 วัน' },
  { key: 'd30', label: '16–30 วัน' },
  { key: 'd60', label: '31–60 วัน' },
  { key: 'd90', label: '61–90 วัน' },
  { key: 'older', label: 'เกิน 90 วัน' },
]

const n = (v: number) => v.toLocaleString('th-TH')

/** '2026-08' → 'ส.ค. 2569' */
function monthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${MONTHS_SHORT[m - 1]} ${y + 543}`
}
function monthRange(ym: string): { from: string; to: string } {
  const [y, m] = ym.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, '0')}` }
}
/** ปีงบประมาณไทย (พ.ศ.) — เริ่ม 1 ต.ค. ของปีก่อน ถึง 30 ก.ย. ของปีนั้น */
function currentFiscalYear(todayStr: string): number {
  const [y, m] = todayStr.split('-').map(Number)
  return y + (m >= 10 ? 1 : 0) + 543
}
function fiscalYearRange(fyBe: number, todayStr: string): { from: string; to: string } {
  const ce = fyBe - 543
  const from = `${ce - 1}-10-01`
  const end = `${ce}-09-30`
  return { from, to: end > todayStr ? todayStr : end }
}
function todayYmd(): string {
  const d = new Date()
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
function pct(part: number, whole: number): string {
  return whole > 0 ? `${((part / whole) * 100).toLocaleString('th-TH', { maximumFractionDigits: 1 })}%` : '—'
}
/** ลิงก์ไปหน้ารายการเคสพร้อมตัวกรอง (แค่แสดงเคสที่ดึงมาแล้ว ไม่ได้สั่งดึงจาก HOSxP ช่วงนั้น) */
function casesUrl(from: string, to: string, tab: 'pending' | 'overdue', scheme = ''): string {
  const p = new URLSearchParams({ from, to, tab })
  if (scheme) p.set('scheme', scheme)
  return `/cases?${p.toString()}`
}

/**
 * เคสที่ยังไม่มีผล REP — หาเงินที่อาจหลุดการส่งเบิก
 * REP มาเฉพาะเคสที่ส่งแล้ว: เคสที่วันรับบริการ "ก่อน" วันล่าสุดใน REP แต่ยังไม่มีผล = น่าจะยังไม่ได้ส่ง (ต้องตรวจ)
 */
export function UnsentPage() {
  const { user } = useAuth()
  const canOpenCases = hasRole(user?.role, 'staff')
  const initToday = todayYmd()
  const initRange = fiscalYearRange(currentFiscalYear(initToday), initToday)
  // ค่าตั้งต้น = ปีงบประมาณปัจจุบัน (1 ต.ค. – วันนี้)
  const [from, setFrom] = useState(initRange.from)
  const [to, setTo] = useState(initRange.to)
  const q = useQuery({
    queryKey: ['unsent', from, to],
    queryFn: () => api.get<UnsentSummary>('unsent', { from: from || undefined, to: to || undefined }),
    placeholderData: (p) => p,
  })
  const s = q.data
  const todayStr = s?.today || todayYmd()
  const thisFy = currentFiscalYear(todayStr)
  const fyList = [thisFy, thisFy - 1, thisFy - 2, thisFy - 3]
  const matchedFy = !from && !to
    ? ''
    : (fyList.find((fy) => {
        const r = fiscalYearRange(fy, todayStr)
        return r.from === from && r.to === to
      })?.toString() ?? 'custom')
  const f = from || s?.from || ''
  const t = to || s?.to || ''
  const hz = s?.rep.horizon ?? null
  const maxAging = s ? Math.max(1, ...AGING.map((a) => s.aging[a.key].amount)) : 1

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ติดตามการส่งเบิก</p>
        <h1>เคสที่ยังไม่มีผล REP</h1>
      </header>

      <p className="notice" role="note">
        REP จาก สปสช. มีเฉพาะเคสที่ส่งไปแล้ว — เคสที่ดึงจาก HOSxP แล้วยังไม่มีผล REP คือเคสที่<strong>ยังไม่ได้ส่ง</strong> หรือ<strong>ส่งแล้วรอผล</strong>
        ระบบใช้ "วันรับบริการล่าสุดที่มีใน REP ที่อัปโหลด" เป็นเส้นแบ่ง: เคสก่อนเส้นนั้นที่ยังไม่มีผล = <strong>น่าจะหลุดการส่ง ควรตรวจก่อน</strong> ·
        นับเงินเฉพาะยอดที่เรียกเก็บกับสิทธิ (paidst 02) — เป็นยอดฝั่ง รพ. ไม่ใช่ยอดที่ สปสช. จะจ่ายจริง
      </p>

      <section className="toolbar toolbar--range" aria-label="ปีงบประมาณและช่วงวันที่รับบริการ">
        <div className="field__control">
          <label htmlFor="unsent-fy" className="sr-only">ปีงบประมาณ</label>
          <select
            id="unsent-fy"
            className="field__input"
            value={matchedFy}
            onChange={(e) => {
              const v = e.target.value
              if (v === '') {
                setFrom('')
                setTo('')
              } else if (v !== 'custom') {
                const r = fiscalYearRange(Number(v), todayStr)
                setFrom(r.from)
                setTo(r.to)
              }
            }}
          >
            <option value="">ปีงบที่ยังส่งได้ (ค่าเริ่มต้น)</option>
            {fyList.map((fy) => {
              const r = fiscalYearRange(fy, todayStr)
              return (
                <option key={fy} value={String(fy)}>
                  ปีงบประมาณ {fy} ({formatDate(r.from)} – {formatDate(r.to)})
                </option>
              )
            })}
            {matchedFy === 'custom' && <option value="custom">ช่วงวันที่กำหนดเอง</option>}
          </select>
        </div>
        <span className="toolbar__divider" aria-hidden="true" />
        <div className="field__control">
          <ThaiDatePicker id="unsent-from" label="ตั้งแต่วันที่" value={f} max={t || undefined} onChange={(v) => { setFrom(v); if (!to && t) setTo(t) }} />
        </div>
        <span aria-hidden="true">ถึง</span>
        <div className="field__control">
          <ThaiDatePicker id="unsent-to" label="ถึงวันที่" value={t} min={f || undefined} max={s?.today} onChange={(v) => { setTo(v); if (!from && f) setFrom(f) }} />
        </div>
        {q.isFetching && <span className="muted">กำลังคำนวณ…</span>}
      </section>

      {q.isError && (
        <p className="alert alert--error" role="alert">
          {q.error instanceof ApiError ? q.error.message : 'โหลดสรุปไม่สำเร็จ'}
        </p>
      )}

      {s && s.totals.cases === 0 && (
        <div className="empty-card">
          <h2 className="empty-card__title">ยังไม่มีเคสที่ดึงจาก HOSxP ในช่วงนี้</h2>
          <p>ดึงเคสได้ที่หน้า "รายการเคส" (หัวหน้างานดึงย้อนหลังได้ครั้งละ 14 วัน) หรือตั้งเวลาดึงอัตโนมัติบนเซิร์ฟเวอร์</p>
        </div>
      )}

      {s && s.totals.cases > 0 && (
        <>
          {s.coverage.days_missing > 0 && (
            <p className="alert alert--warn" role="status">
              มี {n(s.coverage.days_missing)} วันจาก {n(s.coverage.days)} วันในช่วงนี้ที่ไม่มีเคสเลย (น่าจะยังไม่ได้ดึงจาก HOSxP) — ตัวเลขด้านล่างจึง<strong>ต่ำกว่าความจริง</strong>:{' '}
              {s.coverage.gaps.slice(0, 4).map((g) => (g.from === g.to ? formatDate(g.from) : `${formatDate(g.from)} – ${formatDate(g.to)}`)).join(', ')}
              {s.coverage.gap_ranges > 4 ? ` และอีก ${n(s.coverage.gap_ranges - 4)} ช่วง` : ''}
            </p>
          )}
          {!hz && (
            <p className="alert alert--warn" role="status">
              ยังไม่มีไฟล์ REP ที่บันทึกแล้ว จึงแยกไม่ได้ว่าเคสไหน "หลุดการส่ง" กับ "รอผล" — อัปโหลด REP ที่หน้า "อัปโหลดไฟล์ REP" ก่อน
            </p>
          )}

          {s.deadlines.map((d) => (
            <p key={d.deadline} className={`alert ${d.days_left < 0 ? 'alert--error' : d.days_left <= 30 ? 'alert--warn' : 'alert--success'}`} role="status">
              <strong>ปีงบ {d.fiscal_year_be}</strong> (บริการ {formatDate(d.first_date)} – {formatDate(d.last_date)}): ยังไม่มีผล REP {n(d.cases)} เคส · {formatBaht(d.amount)} บาท ·
              ส่งได้ถึง {formatDate(d.deadline)}{' '}
              {d.days_left < 0 ? `(เลยกำหนดมา ${n(-d.days_left)} วัน)` : `(เหลือ ${n(d.days_left)} วัน)`}
            </p>
          ))}

          <section className="stat-grid" aria-label="ภาพรวม">
            <div className="stat stat--danger">
              <p className="stat__label">น่าจะหลุดการส่ง (บาท)</p>
              <p className="stat__value">{formatBaht(s.totals.likely_missed_amount)}</p>
              <p className="stat__hint">
                {n(s.totals.likely_missed)} เคส · รับบริการก่อน {hz ? formatDate(hz) : '—'} แต่ยังไม่มีผล REP
              </p>
            </div>
            <div className="stat stat--warn">
              <p className="stat__label">ยังไม่มีผล REP ทั้งหมด (บาท)</p>
              <p className="stat__value">{formatBaht(s.totals.unsent_amount)}</p>
              <p className="stat__hint">{n(s.totals.unsent)} เคสที่มียอดเรียกเก็บกับสิทธิ (รวมที่รอผล)</p>
            </div>
            <div className="stat stat--success">
              <p className="stat__label">มีผล REP แล้ว</p>
              <p className="stat__value">{pct(s.totals.with_rep, s.totals.cases)}</p>
              <p className="stat__hint">
                {n(s.totals.with_rep)} จาก {n(s.totals.cases)} เคส · ยอด 0 ไม่มีผล {n(s.totals.zero_fund)} เคส (ไม่นับเป็นเงินค้าง)
              </p>
            </div>
            <div className="stat stat--primary">
              <p className="stat__label">REP ล่าสุดครอบคลุมถึง</p>
              <p className="stat__value" style={{ fontSize: '1.4rem' }}>{hz ? formatDate(hz) : 'ยังไม่มี'}</p>
              <p className="stat__hint">
                {n(s.rep.files)} ไฟล์ · อัปโหลดล่าสุด {formatDateTime(s.rep.last_upload)}
              </p>
            </div>
          </section>

          {canOpenCases && hz && s.totals.likely_missed > 0 && (
            <p>
              <Link className="btn btn--primary btn--auto btn--small" to={casesUrl(s.from, hz < s.to ? hz : s.to, 'pending')}>
                เปิดรายการเคสที่น่าจะหลุดการส่ง
              </Link>
            </p>
          )}

          <section className="card stack" aria-label="อายุของเคสที่ยังไม่มีผล">
            <h2>ค้างมานานแค่ไหน</h2>
            <p className="muted" style={{ margin: 0 }}>นับจากวันรับบริการถึงวันนี้ · เฉพาะเคสที่มียอดเรียกเก็บกับสิทธิ</p>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">อายุของเคสที่ยังไม่มีผล REP</caption>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: '9rem' }}>อายุ</th>
                    <th scope="col" className="num" style={{ width: '7rem' }}>เคส</th>
                    <th scope="col" className="num" style={{ width: '10rem' }}>ยอด (บาท)</th>
                    <th scope="col">
                      <span className="sr-only">สัดส่วน</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {AGING.map((a) => {
                    const v = s.aging[a.key]
                    return (
                      <tr key={a.key}>
                        <th scope="row">{a.label}</th>
                        <td className="num">{n(v.cases)}</td>
                        <td className="num">{formatBaht(v.amount)}</td>
                        <td aria-hidden="true">
                          <span style={{ display: 'block', height: 10, borderRadius: 4, background: 'var(--color-primary)', width: `${(v.amount / maxAging) * 100}%`, minWidth: v.amount > 0 ? 4 : 0 }} />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card stack" aria-label="แยกตามสิทธิ">
            <h2>แยกตามกลุ่มสิทธิ</h2>
            {s.schemes.length === 0 ? (
              <p className="muted">ไม่มีเคสที่ค้าง</p>
            ) : (
              <div className="table-wrap">
                <table className="data-table data-table--stack data-table--grid3">
                  <caption className="sr-only">เคสที่ยังไม่มีผล REP แยกตามกลุ่มสิทธิ</caption>
                  <thead>
                    <tr>
                      <th scope="col">กลุ่มสิทธิ</th>
                      <th scope="col" className="num">ยังไม่มีผล (เคส)</th>
                      <th scope="col" className="num">น่าจะหลุดการส่ง (เคส)</th>
                      <th scope="col" className="num">ยอด (บาท)</th>
                      {canOpenCases && (
                        <th scope="col">
                          <span className="sr-only">ดูรายการ</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {s.schemes.map((x) => (
                      <tr key={x.scheme_main || '-'}>
                        <th scope="row">{fundGroupLabel(x.scheme_main, x.name)}</th>
                        <td className="num" data-label="ยังไม่มีผล">{n(x.cases)}</td>
                        <td className="num" data-label="น่าจะหลุดการส่ง">{n(x.likely_missed)}</td>
                        <td className="num" data-label="ยอด (บาท)">{formatBaht(x.amount)}</td>
                        {canOpenCases && (
                          <td className="actions-cell">
                            <Link className="btn btn--secondary btn--small" to={casesUrl(s.from, s.to, 'pending', x.scheme_main || '-')} aria-label={`ดูเคส ${fundGroupLabel(x.scheme_main, x.name)} ที่ยังไม่มีผล REP`}>
                              ดูเคส
                            </Link>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card stack" aria-label="รายเดือน">
            <h2>รายเดือนที่รับบริการ</h2>
            <div className="table-wrap">
              <table className="data-table data-table--stack data-table--grid3">
                <caption className="sr-only">ความครอบคลุมของผล REP รายเดือน</caption>
                <thead>
                  <tr>
                    <th scope="col">เดือน</th>
                    <th scope="col" className="num">เคสทั้งหมด</th>
                    <th scope="col" className="num">มีผล REP</th>
                    <th scope="col" className="num">ยังไม่มีผล (มียอด)</th>
                    <th scope="col" className="num">ยอดยังไม่มีผล (บาท)</th>
                    <th scope="col" className="num">น่าจะหลุด (บาท)</th>
                    {canOpenCases && (
                      <th scope="col">
                        <span className="sr-only">ดูรายการ</span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {s.months.map((m) => {
                    const r = monthRange(m.month)
                    const rf = r.from < s.from ? s.from : r.from
                    const rt = r.to > s.to ? s.to : r.to
                    return (
                      <tr key={m.month}>
                        <th scope="row">{monthLabel(m.month)}</th>
                        <td className="num" data-label="เคสทั้งหมด">{n(m.cases)}</td>
                        <td className="num" data-label="มีผล REP">
                          {n(m.with_rep)} <span className="muted">({pct(m.with_rep, m.cases)})</span>
                        </td>
                        <td className="num" data-label="ยังไม่มีผล (มียอด)">{n(m.unsent)}</td>
                        <td className="num" data-label="ยอดยังไม่มีผล">{formatBaht(m.unsent_amount)}</td>
                        <td className="num" data-label="น่าจะหลุด">{formatBaht(m.likely_missed_amount)}</td>
                        {canOpenCases && (
                          <td className="actions-cell">
                            {m.unsent > 0 && (
                              <Link className="btn btn--secondary btn--small" to={casesUrl(rf, rt, 'pending')} aria-label={`ดูเคสเดือน ${monthLabel(m.month)} ที่ยังไม่มีผล REP`}>
                                ดูเคส
                              </Link>
                            )}
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <p className="muted">
            กำหนดส่งอนุมานจากกติกาปีงบ 2569 (บริการ 16 ก.ย. – 15 ก.ย. ส่งได้ถึง 31 ธ.ค.) ยังไม่ได้ยืนยันกับคู่มือปีงบ 2570 · เคสที่ไม่มีผล REP อาจส่งแล้วแต่จับคู่ REP ไม่ได้ — ดูแถบ "ผล REP ที่ยังชนไม่เจอ" ที่หน้ารายการเคส
          </p>
        </>
      )}
    </div>
  )
}
