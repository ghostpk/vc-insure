import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { GroupedBarChart, type GroupDatum, type Series } from '@/components/GroupedBarChart'
import { COLOR_A, MONEY_SERIES, monthLong, monthShort } from '@/components/MonthlyCharts'
import { api, ApiError, type MonthlySummary } from '@/lib/api'
import { formatBaht, formatDate } from '@/lib/format'

const n = (v: number) => v.toLocaleString('th-TH')
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toLocaleString('th-TH', { maximumFractionDigits: 1 })}%` : '—')

/**
 * สรุปรายเดือนของปีงบ (ต.ค.–ก.ย.): ผู้ใช้บริการแต่ละเดือน และยอดที่ควรเบิกเทียบกับที่ได้รับ
 * กดแท่งหรือแถวของเดือนเพื่อดูรายวัน
 */
export function MonthlyPage() {
  const [fy, setFy] = useState<number | null>(null)
  const [month, setMonth] = useState('')
  const [metric, setMetric] = useState<'visits' | 'patients'>('visits')
  const q = useQuery({
    queryKey: ['monthly', fy, month],
    queryFn: () => api.get<MonthlySummary>('monthly', { fy: fy ?? undefined, m: month || undefined }),
    placeholderData: (p) => p,
  })
  const d = q.data
  const toggleMonth = (ym: string) => setMonth((cur) => (cur === ym ? '' : ym))

  const users: Series[] = [{ key: 'v', label: metric === 'visits' ? 'ครั้งที่รับบริการ' : 'จำนวนคน', color: COLOR_A }]
  const monthData = (field: 'users' | 'money'): GroupDatum[] =>
    (d?.months ?? []).map((m) => {
      const future = m.days_elapsed === 0
      const title =
        field === 'users'
          ? `${monthLong(m.month)}\nครั้งที่รับบริการ ${n(m.visits)} · ผู้ป่วย ${n(m.patients)} คน`
          : `${monthLong(m.month)}\nควรเบิก ${formatBaht(m.expected)} บาท\nส่งเบิกใน REP ${formatBaht(m.rep_claim)} บาท\nได้รับชดเชย ${formatBaht(m.rep_paid)} บาท`
      return {
        label: monthShort(m.month),
        values: (field === 'users' ? { v: m[metric] } : { expected: m.expected, rep_paid: m.rep_paid }) as Record<string, number>,
        title: future ? `${monthLong(m.month)} (ยังไม่ถึง)` : title,
        onSelect: future ? undefined : () => toggleMonth(m.month),
        selected: month === m.month,
        future,
      }
    })
  const dayData = (field: 'users' | 'money'): GroupDatum[] =>
    (d?.detail?.days ?? []).map((x) => ({
      label: String(Number(x.date.slice(8, 10))),
      values: (field === 'users' ? { v: x[metric] } : { expected: x.expected, rep_paid: x.rep_paid }) as Record<string, number>,
      title: x.future
        ? `${formatDate(x.date)} (ยังไม่ถึง)`
        : field === 'users'
          ? `${formatDate(x.date)}\nครั้งที่รับบริการ ${n(x.visits)} · ผู้ป่วย ${n(x.patients)} คน`
          : `${formatDate(x.date)}\nควรเบิก ${formatBaht(x.expected)} บาท\nได้รับชดเชย ${formatBaht(x.rep_paid)} บาท`,
      future: x.future,
    }))

  const t = d?.totals
  const thin = (d?.months ?? []).filter((m) => m.days_elapsed > 0 && m.days_with_data < m.days_elapsed)

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ผลการเบิก</p>
        <h1>สรุปรายเดือนตามปีงบ</h1>
      </header>

      <p className="notice" role="note">
        ผู้ใช้บริการนับจากเคส UC ผู้ป่วยนอกที่ดึงจาก HOSxP (1 visit = 1 ครั้ง) · <strong>ควรเบิก</strong> = ยอดเรียกเก็บกับสิทธิ (paidst 02) ตามข้อมูล รพ. ·{' '}
        <strong>ได้รับชดเชย</strong> = ยอดที่ สปสช. จ่ายตาม REP ที่อัปโหลดและชนกับเคสได้ — ยอดชดเชยมักต่ำกว่ายอดเรียกเก็บ (จ่ายตาม Fee Schedule/Point)
        จึงใช้ดูแนวโน้มและเดือนที่ขาด ไม่ใช่ตัวเลขที่ต้องเท่ากัน · เดือนนับตามวันที่<strong>รับบริการ</strong> · ปีงบ 1 ต.ค. – 30 ก.ย.
      </p>

      <section className="toolbar toolbar--range" aria-label="เลือกปีงบ">
        <div className="field__control">
          <label htmlFor="mo-fy" className="sr-only">ปีงบประมาณ</label>
          <select
            id="mo-fy"
            className="field__input"
            value={d?.fy_be ?? ''}
            onChange={(e) => {
              setFy(Number(e.target.value))
              setMonth('')
            }}
          >
            {(d?.fy_options ?? []).map((y) => (
              <option key={y} value={y}>
                ปีงบ {y}
              </option>
            ))}
          </select>
        </div>
        {d && (
          <span className="muted">
            {formatDate(d.from)} – {formatDate(d.to)}
          </span>
        )}
        {month && (
          <button type="button" className="btn btn--secondary btn--auto btn--small" onClick={() => setMonth('')}>
            ดูทั้งปีงบ
          </button>
        )}
        {q.isFetching && <span className="muted">กำลังคำนวณ…</span>}
      </section>

      {q.isError && (
        <p className="alert alert--error" role="alert">
          {q.error instanceof ApiError ? q.error.message : 'โหลดสรุปไม่สำเร็จ'}
        </p>
      )}

      {d && t && t.visits === 0 && (
        <div className="empty-card">
          <h2 className="empty-card__title">ยังไม่มีเคสที่ดึงจาก HOSxP ในปีงบ {d.fy_be}</h2>
          <p>ดึงเคสได้ที่หน้า "รายการเคส" หรือตั้งเวลาดึงอัตโนมัติบนเซิร์ฟเวอร์</p>
        </div>
      )}

      {d && t && t.visits > 0 && (
        <>
          {thin.length > 0 && (
            <p className="alert alert--warn" role="status">
              บางเดือนมีวันที่ไม่มีเคสเลย (น่าจะยังไม่ได้ดึงจาก HOSxP) ตัวเลขของเดือนนั้นจึง<strong>ต่ำกว่าความจริง</strong>:{' '}
              {thin.map((m) => `${monthShort(m.month)} (มีข้อมูล ${n(m.days_with_data)}/${n(m.days_elapsed)} วัน)`).join(', ')}
            </p>
          )}
          {d.rep_linked === false && (
            <p className="alert alert--warn" role="status">
              อ่านผล REP ไม่ได้ ยอด "ส่งเบิกใน REP" และ "ได้รับชดเชย" จึงเป็น 0 — ตรวจว่ารัน migration 006 (คอลัมน์ case_id ของตาราง insure_claim_result) บนฐานข้อมูลแล้ว
            </p>
          )}
          {d.rep_unmatched.rows > 0 && (
            <p className="alert alert--warn" role="status">
              มีผล REP {n(d.rep_unmatched.rows)} รายการในปีงบนี้ที่ยังจับคู่กับเคสไม่ได้ (ชดเชย {formatBaht(d.rep_unmatched.paid_amount)} บาท) — ไม่รวมในยอด "ได้รับชดเชย" ด้านล่าง ดูที่แถบ "ผล REP ที่ยังชนไม่เจอ" หน้ารายการเคส
            </p>
          )}

          <section className="stat-grid" aria-label={`ภาพรวมปีงบ ${d.fy_be}`}>
            <div className="stat stat--primary">
              <p className="stat__label">ผู้ใช้บริการ</p>
              <p className="stat__value">{n(t.visits)} ครั้ง</p>
              <p className="stat__hint">{n(t.patients)} คน (ไม่ซ้ำทั้งปีงบ)</p>
            </div>
            <div className="stat stat--primary">
              <p className="stat__label">ควรเบิก (บาท)</p>
              <p className="stat__value">{formatBaht(t.expected)}</p>
              <p className="stat__hint">ยังไม่มีผล REP {formatBaht(t.unsent_amount)} บาท · ค่าใช้จ่ายรวมทุกสิทธิ {formatBaht(t.income)}</p>
            </div>
            <div className="stat stat--warn">
              <p className="stat__label">ส่งเบิกแล้วตาม REP (บาท)</p>
              <p className="stat__value">{formatBaht(t.rep_claim)}</p>
              <p className="stat__hint">{pct(t.rep_claim, t.expected)} ของยอดที่ควรเบิก · {n(t.with_rep)} จาก {n(t.visits)} เคสมีผล REP</p>
            </div>
            <div className="stat stat--success">
              <p className="stat__label">ได้รับชดเชย (บาท)</p>
              <p className="stat__value">{formatBaht(t.rep_paid)}</p>
              <p className="stat__hint">{pct(t.rep_paid, t.rep_claim)} ของยอดที่ส่งเบิก</p>
            </div>
          </section>

          <section className="card stack" aria-label="ผู้ใช้บริการรายเดือน">
            <div className="section-head section-head--row">
              <h2>ผู้ใช้บริการรายเดือน</h2>
              <div className="role-tabs" role="group" aria-label="หน่วยนับ">
                <button type="button" className={`role-tab${metric === 'visits' ? ' role-tab--active' : ''}`} aria-pressed={metric === 'visits'} onClick={() => setMetric('visits')}>
                  ครั้งที่รับบริการ
                </button>
                <button type="button" className={`role-tab${metric === 'patients' ? ' role-tab--active' : ''}`} aria-pressed={metric === 'patients'} onClick={() => setMetric('patients')}>
                  จำนวนคน
                </button>
              </div>
            </div>
            <p className="muted" style={{ margin: 0 }}>กดแท่งของเดือนเพื่อดูรายวัน · จำนวนคนต่อเดือน: คนที่มาหลายเดือนนับในทุกเดือนที่มา</p>
            <GroupedBarChart series={users} data={monthData('users')} ariaLabel={`${metric === 'visits' ? 'ครั้งที่รับบริการ' : 'จำนวนผู้ป่วย'}รายเดือน ปีงบ ${d.fy_be}`} formatTick={(v) => v.toLocaleString('th-TH')} />
          </section>

          <section className="card stack" aria-label="ยอดที่ควรเบิกเทียบกับที่ได้รับ">
            <h2>ยอดที่ควรเบิก เทียบกับที่ได้รับชดเชย (บาท)</h2>
            <GroupedBarChart series={MONEY_SERIES} data={monthData('money')} ariaLabel={`ยอดที่ควรเบิกเทียบกับที่ได้รับชดเชยรายเดือน ปีงบ ${d.fy_be}`} />
          </section>

          <section className="card stack" aria-label="ตารางรายเดือน">
            <h2>ตารางรายเดือน</h2>
            <div className="table-wrap">
              <table className="data-table data-table--stack data-table--grid3">
                <caption className="sr-only">ผู้ใช้บริการและยอดเบิกรายเดือน ปีงบ {d.fy_be}</caption>
                <thead>
                  <tr>
                    <th scope="col">เดือน</th>
                    <th scope="col" className="num">ครั้ง</th>
                    <th scope="col" className="num">คน</th>
                    <th scope="col" className="num">ควรเบิก</th>
                    <th scope="col" className="num">ยังไม่มีผล REP</th>
                    <th scope="col" className="num">ส่งเบิกใน REP</th>
                    <th scope="col" className="num">ได้รับชดเชย</th>
                    <th scope="col">
                      <span className="sr-only">รายวัน</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.months.map((m) => (
                    <tr key={m.month} className={month === m.month ? 'row--selected' : undefined}>
                      <th scope="row">
                        {monthLong(m.month)}
                        {m.days_elapsed === 0 && <span className="muted"> (ยังไม่ถึง)</span>}
                      </th>
                      <td data-label="ครั้ง" className="num">{n(m.visits)}</td>
                      <td data-label="คน" className="num">{n(m.patients)}</td>
                      <td data-label="ควรเบิก" className="num">{formatBaht(m.expected)}</td>
                      <td data-label="ยังไม่มีผล REP" className="num">{formatBaht(m.unsent_amount)}</td>
                      <td data-label="ส่งเบิกใน REP" className="num">{formatBaht(m.rep_claim)}</td>
                      <td data-label="ได้รับชดเชย" className="num">{formatBaht(m.rep_paid)}</td>
                      <td className="actions-cell">
                        {m.days_elapsed > 0 && (
                          <button type="button" className={`btn btn--small ${month === m.month ? 'btn--primary' : 'btn--secondary'}`} aria-pressed={month === m.month} aria-label={`ดูรายวัน ${monthLong(m.month)}`} onClick={() => toggleMonth(m.month)}>
                            {month === m.month ? 'ซ่อนรายวัน' : 'ดูรายวัน'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">รวมปีงบ {d.fy_be}</th>
                    <td data-label="ครั้ง" className="num">{n(t.visits)}</td>
                    <td data-label="คน" className="num">{n(t.patients)}</td>
                    <td data-label="ควรเบิก" className="num">{formatBaht(t.expected)}</td>
                    <td data-label="ยังไม่มีผล REP" className="num">{formatBaht(t.unsent_amount)}</td>
                    <td data-label="ส่งเบิกใน REP" className="num">{formatBaht(t.rep_claim)}</td>
                    <td data-label="ได้รับชดเชย" className="num">{formatBaht(t.rep_paid)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          {d.detail && (
            <section className="card stack" aria-label={`รายวัน ${monthLong(d.detail.month)}`}>
              <h2>รายวัน {monthLong(d.detail.month)}</h2>
              <GroupedBarChart series={users} data={dayData('users')} ariaLabel={`${metric === 'visits' ? 'ครั้งที่รับบริการ' : 'จำนวนผู้ป่วย'}รายวัน ${monthLong(d.detail.month)}`} labelEvery={2} height={130} formatTick={(v) => v.toLocaleString('th-TH')} />
              <GroupedBarChart series={MONEY_SERIES} data={dayData('money')} ariaLabel={`ยอดที่ควรเบิกเทียบกับที่ได้รับชดเชยรายวัน ${monthLong(d.detail.month)}`} labelEvery={2} height={150} />
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">รายวัน {monthLong(d.detail.month)}</caption>
                  <thead>
                    <tr>
                      <th scope="col">วันที่</th>
                      <th scope="col" className="num">ครั้ง</th>
                      <th scope="col" className="num">คน</th>
                      <th scope="col" className="num">ควรเบิก</th>
                      <th scope="col" className="num">ส่งเบิกใน REP</th>
                      <th scope="col" className="num">ได้รับชดเชย</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.detail.days
                      .filter((x) => !x.future)
                      .map((x) => (
                        <tr key={x.date}>
                          <th scope="row">{formatDate(x.date)}</th>
                          <td className="num">{n(x.visits)}</td>
                          <td className="num">{n(x.patients)}</td>
                          <td className="num">{formatBaht(x.expected)}</td>
                          <td className="num">{formatBaht(x.rep_claim)}</td>
                          <td className="num">{formatBaht(x.rep_paid)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  )
}
