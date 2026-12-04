import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError, type FundSummary } from '@/lib/api'
import { formatBaht, formatDate } from '@/lib/format'

/** ปีงบประมาณ (พ.ศ.) ของวันนี้ — ต.ค.–ธ.ค. นับเป็นปีถัดไป */
function currentFiscalYear(now = new Date()): number {
  return now.getFullYear() + (now.getMonth() >= 9 ? 1 : 0) + 543
}

export const GROUP_ORDER = ['HC', 'AE', 'INST', 'IP', 'DMIS', 'PP', 'DRUG']
export const GROUP_HINT: Record<string, string> = {
  HC: 'ค่าใช้จ่ายสูง/บริการเฉพาะ',
  AE: 'อุบัติเหตุฉุกเฉิน',
  INST: 'อวัยวะเทียม/อุปกรณ์',
  IP: 'ผู้ป่วยใน',
  DMIS: 'โรคเฉพาะ',
  PP: 'ส่งเสริมป้องกัน',
  DRUG: 'ยา',
}

export function FundsPage() {
  const thisFy = currentFiscalYear()
  // null = ให้เซิร์ฟเวอร์เลือกปีงบของไฟล์ที่บันทึกล่าสุด
  const [picked, setPicked] = useState<number | null>(null)

  const q = useQuery({ queryKey: ['fund-summary', picked], queryFn: () => api.get<FundSummary>('fund_summary', { t: picked ?? undefined }), placeholderData: (p) => p })
  const s = q.data
  const fy = picked ?? s?.fy ?? thisFy
  const years = Array.from(new Set([thisFy, thisFy - 1, thisFy - 2, fy])).sort((a, b) => b - a)
  const paidTotal = Object.values(s?.groups ?? {}).reduce((a, g) => a + g.paid, 0)
  const maxPaid = Math.max(1, ...GROUP_ORDER.map((g) => s?.groups[g]?.paid ?? 0))
  const rate = s && s.totals.claim > 0 ? (s.totals.paid / s.totals.claim) * 100 : 0

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ผลการเบิก</p>
        <h1>ผลรายกองทุน</h1>
      </header>

      <section className="toolbar" aria-label="ปีงบประมาณ">
        <div className="role-tabs" role="group" aria-label="ปีงบประมาณ">
          {years.map((y) => (
            <button key={y} type="button" className={`role-tab${fy === y ? ' role-tab--active' : ''}`} aria-pressed={fy === y} onClick={() => setPicked(y)}>
              ปีงบ {y}
            </button>
          ))}
        </div>
        {s && <p className="muted" style={{ margin: 0 }}>{formatDate(s.from)} – {formatDate(s.to)} · นับจากวันส่งไฟล์ REP ที่บันทึกแล้ว</p>}
      </section>

      {q.isError && (
        <p className="alert alert--error" role="alert">
          {q.error instanceof ApiError ? q.error.message : 'โหลดผลไม่สำเร็จ'}
        </p>
      )}

      {s && s.files.length === 0 && (
        <div className="empty-card">
          <h2 className="empty-card__title">ยังไม่มีไฟล์ REP ของปีงบ {s.fy}</h2>
          <p>เจ้าหน้าที่เคลมอัปโหลดไฟล์ REP ได้ที่เมนู "อัปโหลดไฟล์ REP" ผลจะขึ้นที่นี่ทันที</p>
        </div>
      )}

      {s && s.files.length > 0 && (
        <>
          <p className="notice" role="note">
            ยอดรายกลุ่มกองทุนมาจากชีต Summary ของ สปสช. ซึ่งนับ<strong>เฉพาะเคสที่ผ่าน</strong> · "ยอดเรียกเก็บ/ชดเชยรวม" ในการ์ดด้านล่างรวมเคสทั้งหมดที่อยู่ในไฟล์
          </p>

          <section className="stat-grid" aria-label="ภาพรวม">
            <div className="stat stat--primary">
              <p className="stat__label">เคสทั้งหมด</p>
              <p className="stat__value">{s.totals.cases.toLocaleString('th-TH')}</p>
              <p className="stat__hint">ผ่าน {s.totals.passed.toLocaleString('th-TH')} · ไม่ผ่าน {s.totals.failed.toLocaleString('th-TH')}</p>
            </div>
            <div className="stat stat--success">
              <p className="stat__label">ชดเชยแล้ว (บาท)</p>
              <p className="stat__value">{formatBaht(s.totals.paid)}</p>
              <p className="stat__hint">จากเรียกเก็บ {formatBaht(s.totals.claim)} (รวมเคสที่ไม่ผ่าน)</p>
            </div>
            <div className="stat stat--warn">
              <p className="stat__label">ได้รับชดเชย</p>
              <p className="stat__value">
                {rate.toFixed(1)} <span className="stat__unit">%</span>
              </p>
              <p className="stat__hint">ของยอดเรียกเก็บ</p>
            </div>
            <div className={`stat ${s.by_status.error + s.by_status.denied > 0 ? 'stat--danger' : 'stat--success'}`}>
              <p className="stat__label">ต้องแก้ไข</p>
              <p className="stat__value">{(s.by_status.error + s.by_status.denied).toLocaleString('th-TH')}</p>
              <p className="stat__hint">มีรายการจ่าย 0: {s.by_status.partial.toLocaleString('th-TH')}</p>
            </div>
          </section>

          <section className="card" aria-labelledby="h-groups">
            <h2 id="h-groups">แยกตามกลุ่มกองทุน</h2>
            <div className="table-wrap">
              <table className="data-table">
                <caption className="sr-only">เรียกเก็บและชดเชยรายกลุ่มกองทุน ปีงบ {s.fy}</caption>
                <thead>
                  <tr>
                    <th scope="col">กลุ่ม</th>
                    <th scope="col" className="num">เรียกเก็บ</th>
                    <th scope="col" className="num">ชดเชย</th>
                    <th scope="col">สัดส่วนชดเชย</th>
                  </tr>
                </thead>
                <tbody>
                  {GROUP_ORDER.map((g) => {
                    const v = s.groups[g] ?? { claim: 0, paid: 0 }
                    return (
                      <tr key={g}>
                        <th scope="row">
                          {g} <span className="muted">{GROUP_HINT[g]}</span>
                        </th>
                        <td className="num">{formatBaht(v.claim)}</td>
                        <td className="num">{formatBaht(v.paid)}</td>
                        <td>
                          <span className="hbar" aria-hidden="true">
                            <span className="hbar__fill" style={{ width: `${(v.paid / maxPaid) * 100}%` }} />
                          </span>
                          <span className="muted"> {paidTotal > 0 ? ((v.paid / paidTotal) * 100).toFixed(1) : '0.0'}%</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <div className="two-col">
            <section aria-labelledby="h-scheme">
              <h2 id="h-scheme">แยกตามสิทธิ</h2>
              <div className="table-wrap">
                <table className="data-table data-table--stack">
                  <caption className="sr-only">เคสแยกตามสิทธิหลัก</caption>
                  <thead>
                    <tr>
                      <th scope="col">สิทธิ</th>
                      <th scope="col">เคส</th>
                      <th scope="col">ไม่ผ่าน</th>
                      <th scope="col" className="num">ชดเชย</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.by_scheme.map((r) => (
                      <tr key={r.scheme}>
                        <th scope="row">{r.scheme}</th>
                        <td data-label="เคส">{r.cases.toLocaleString('th-TH')}</td>
                        <td data-label="ไม่ผ่าน">{r.failed.toLocaleString('th-TH')}</td>
                        <td data-label="ชดเชย" className="num">{formatBaht(r.paid)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section aria-labelledby="h-err">
              <h2 id="h-err">รหัสที่ติดมากสุด</h2>
              <div className="table-wrap">
                <table className="data-table data-table--stack">
                  <caption className="sr-only">รหัสที่ติดมากสุด</caption>
                  <thead>
                    <tr>
                      <th scope="col">รหัส</th>
                      <th scope="col">เคส</th>
                      <th scope="col">ความหมาย</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.top_errors.map((e) => (
                      <tr key={`${e.class}-${e.code}`}>
                        <th scope="row">{e.code}</th>
                        <td data-label="เคส">{e.count}</td>
                        <td data-label="ความหมาย">{e.description || <span className="muted">{e.class === 'deny' ? 'DENY ระดับรายการ — ดูรายละเอียดในเคส' : 'ยังไม่มีคำอธิบาย'}</span>}</td>
                      </tr>
                    ))}
                    {s.top_errors.length === 0 && (
                      <tr>
                        <td colSpan={3} className="muted">ไม่มีเคสที่ติดรหัส</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <section aria-labelledby="h-rep">
            <h2 id="h-rep">ไฟล์ REP ที่รวม ({s.files.length})</h2>
            <div className="table-wrap">
              <table className="data-table data-table--stack">
                <caption className="sr-only">ไฟล์ REP ที่รวมในปีงบ {s.fy}</caption>
                <thead>
                  <tr>
                    <th scope="col">REP</th>
                    <th scope="col">วันส่ง</th>
                    <th scope="col">เคส</th>
                    <th scope="col" className="num">เรียกเก็บ</th>
                    <th scope="col" className="num">ชดเชย</th>
                  </tr>
                </thead>
                <tbody>
                  {s.files.map((f) => (
                    <tr key={f.id}>
                      <th scope="row">
                        {f.case_type} {f.rep_no}
                        {!f.reconciled && <span className="badge badge--danger"> ยอดไม่ตรง Summary</span>}
                      </th>
                      <td data-label="วันส่ง">{formatDate(f.send_date)}</td>
                      <td data-label="เคส">
                        {f.case_count.toLocaleString('th-TH')} <span className="muted">(ไม่ผ่าน {f.fail_count})</span>
                      </td>
                      <td data-label="เรียกเก็บ" className="num">{formatBaht(f.total_claim)}</td>
                      <td data-label="ชดเชย" className="num">{formatBaht(f.total_paid)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      <p className="muted">ข้อมูลจากไฟล์ REP เท่านั้น — การจับคู่กับเคสใน HOSxP และยอดที่ยังไม่ส่งเบิกจะมาในรอบถัดไป (ปีงบประมาณเริ่ม 1 ต.ค. ของปีก่อน)</p>
    </div>
  )
}
