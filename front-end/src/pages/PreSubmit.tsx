import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pager } from '@/components/Pager'
import { ThaiDatePicker } from '@/components/ThaiDatePicker'
import { api, ApiError, type AuditLevel, type PreAudit } from '@/lib/api'
import { LEVEL_LABEL, levelBadge } from '@/lib/audit'
import { formatBaht, formatDate, formatTime } from '@/lib/format'
import { CaseModal, fundGroupLabel } from '@/pages/Cases'

const MAX_DAYS = 31
const n = (v: number) => v.toLocaleString('th-TH')
const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString('th-TH', { maximumFractionDigits: 1 })}% ของเคสที่ตรวจ` : 'ไม่มีเคสในช่วงนี้')

function ymd(d: Date): string {
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
function shiftDays(base: Date, delta: number): string {
  return ymd(new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta))
}
function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(to + 'T00:00:00') - Date.parse(from + 'T00:00:00')) / 86400000) + 1
}

/**
 * ตรวจก่อนส่ง — 2 ชุด
 *  ห้ามส่ง (block): ส่งไปตามข้อมูลตอนนี้ติดรหัส C แน่นอน ต้องแก้ใน HOSxP ก่อน
 *  ควรตรวจ (warn): เสี่ยงติด C/DENY แต่มีกรณีที่ถูกต้องได้ ให้คนตรวจแล้วตัดสิน
 * กฎคำนวณที่ back-end (models/audit_rules.php) จากข้อมูลที่ดึงจาก HOSxP ล่าสุด
 */
export function PreSubmitPage() {
  const now = new Date()
  const today = ymd(now)
  const presets = [
    { label: 'วันนี้', from: today, to: today },
    { label: 'เมื่อวาน', from: shiftDays(now, -1), to: shiftDays(now, -1) },
    { label: '7 วัน', from: shiftDays(now, -6), to: today },
    { label: '31 วัน', from: shiftDays(now, -30), to: today },
  ]
  const [from, setFrom] = useState(presets[2].from)
  const [to, setTo] = useState(today)
  const [scope, setScope] = useState<'pending' | 'all'>('pending')
  const [level, setLevel] = useState<'' | AuditLevel>('')
  const [rule, setRule] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(50)
  const [openId, setOpenId] = useState<number | null>(null)
  const [allRules, setAllRules] = useState(false)

  const span = from && to ? spanDays(from, to) : 0
  const rangeOk = Boolean(from) && Boolean(to) && from <= to && span <= MAX_DAYS
  const q = useQuery({
    queryKey: ['pre-audit', from, to, scope, level, rule, page, pageSize],
    enabled: rangeOk,
    queryFn: () =>
      api.get<PreAudit>('pre_audit', { from, to, t: scope, lv: level || undefined, rule: rule || undefined, limit: pageSize, offset: page * pageSize }),
    placeholderData: (p) => p,
  })
  const d = q.data
  const reset = () => setPage(0)
  const warned = d?.summary.warned ?? 0
  const ruleDef = d?.rules.find((r) => r.code === rule)

  const levelTabs: { key: '' | AuditLevel; label: string; count?: number }[] = [
    { key: '', label: 'ทุกเคสที่ไม่ผ่าน', count: d ? d.summary.blocked + warned : undefined },
    { key: 'block', label: 'ห้ามส่ง', count: d?.summary.blocked },
    { key: 'warn', label: 'ควรตรวจ (ส่งได้)', count: d ? warned : undefined },
  ]

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">งานเคลม</p>
        <h1>ตรวจก่อนส่ง</h1>
      </header>

      <p className="notice" role="note">
        <strong>ห้ามส่ง</strong> = ข้อมูลใน HOSxP ตอนนี้จะทำให้ติดรหัส C แน่นอน ต้องแก้ก่อน · <strong>ควรตรวจ</strong> = เสี่ยงติด C/DENY แต่บางกรณีถูกต้องได้
        ให้ตรวจแล้วตัดสินเอง · แก้ใน HOSxP แล้วกด "ดึงจาก HOSxP" ที่หน้ารายการเคส (หรือรอรอบดึงอัตโนมัติ) ผลตรวจจะอัปเดตเอง ·
        ตรวจจากข้อมูลระดับ visit ที่ดึงมาเท่านั้น ยังไม่ได้ตรวจรายการยา/หัตถการรายตัว
      </p>

      <section className="toolbar toolbar--range" aria-label="ช่วงวันที่รับบริการ">
        <div className="preset-group" role="group" aria-label="ช่วงวันที่ด่วน">
          {presets.map((p) => {
            const active = from === p.from && to === p.to
            return (
              <button key={p.label} type="button" className={`preset-btn${active ? ' preset-btn--active' : ''}`} aria-pressed={active} onClick={() => { setFrom(p.from); setTo(p.to); reset() }}>
                {p.label}
              </button>
            )
          })}
        </div>
        <span className="toolbar__divider" aria-hidden="true" />
        <div className="field__control">
          <ThaiDatePicker id="pa-from" label="ตั้งแต่วันที่" value={from} max={to || undefined} onChange={(v) => { setFrom(v); reset() }} />
        </div>
        <span aria-hidden="true">ถึง</span>
        <div className="field__control">
          <ThaiDatePicker id="pa-to" label="ถึงวันที่" value={to} min={from || undefined} max={today} onChange={(v) => { setTo(v); reset() }} />
        </div>
      </section>

      <div className="role-tabs" role="group" aria-label="เคสที่ตรวจ">
        <button type="button" className={`role-tab${scope === 'pending' ? ' role-tab--active' : ''}`} aria-pressed={scope === 'pending'} onClick={() => { setScope('pending'); reset() }}>
          ยังไม่มีผล REP (ยังไม่ได้ส่ง/รอผล)
        </button>
        <button type="button" className={`role-tab${scope === 'all' ? ' role-tab--active' : ''}`} aria-pressed={scope === 'all'} onClick={() => { setScope('all'); reset() }}>
          ทุกเคส + ย้อนเทียบผล REP
        </button>
      </div>

      {span > MAX_DAYS && (
        <p className="alert alert--warn" role="alert">
          ตรวจได้ครั้งละไม่เกิน {MAX_DAYS} วัน (เลือกไว้ {n(span)} วัน)
        </p>
      )}
      {q.isError && (
        <p className="alert alert--error" role="alert">
          {q.error instanceof ApiError ? q.error.message : 'ตรวจไม่สำเร็จ'}
        </p>
      )}

      {d && (
        <>
          {d.summary.checked > 0 && d.summary.cid_unknown > 0 && (
            <p className="alert alert--warn" role="status">
              ถอดเลขบัตรไม่ได้ {n(d.summary.cid_unknown)} เคส จึงยังไม่ได้ตรวจกฎ PA01 ของเคสเหล่านั้น — ตรวจค่า CID_ENC_KEY ใน .env ของเซิร์ฟเวอร์
            </p>
          )}
          {d.summary.checked >= 20 && d.summary.cid_missing / d.summary.checked > 0.5 && (
            <p className="alert alert--warn" role="status">
              เคสส่วนใหญ่ ({n(d.summary.cid_missing)} จาก {n(d.summary.checked)}) ไม่มีเลขบัตรเลย — อาจเกิดจากตอนดึงเคสเซิร์ฟเวอร์ยังไม่ได้ตั้ง CID_ENC_KEY (ไม่ใช่ข้อมูลผิดจริง) ให้ตั้งคีย์แล้วดึงช่วงนั้นใหม่
            </p>
          )}

          <section className="stat-grid" aria-label="ภาพรวมผลตรวจ">
            <div className="stat stat--primary">
              <p className="stat__label">เคสที่ตรวจ</p>
              <p className="stat__value">{n(d.summary.checked)}</p>
              <p className="stat__hint">
                {formatDate(d.from)} – {formatDate(d.to)} · {d.scope === 'pending' ? 'เฉพาะที่ยังไม่มีผล REP' : 'ทุกเคส'}
              </p>
            </div>
            <div className={`stat ${d.summary.blocked > 0 ? 'stat--danger' : 'stat--success'}`}>
              <p className="stat__label">ห้ามส่ง ต้องแก้ก่อน</p>
              <p className="stat__value">{n(d.summary.blocked)}</p>
              <p className="stat__hint">{pct(d.summary.blocked, d.summary.checked)} · ค้าง {formatBaht(d.summary.blocked_amount)} บาท</p>
            </div>
            <div className={`stat ${warned > 0 ? 'stat--warn' : 'stat--success'}`}>
              <p className="stat__label">ควรตรวจก่อนส่ง</p>
              <p className="stat__value">{n(warned)}</p>
              <p className="stat__hint">ไม่ติดกฎห้ามส่ง แต่เสี่ยง · ยอด {formatBaht(d.summary.warned_amount ?? 0)} บาท</p>
            </div>
            {d.scope === 'all' && (
              <div className="stat stat--success">
                <p className="stat__label">ย้อนเทียบ: กฎจับรหัส C ได้ล่วงหน้า</p>
                <p className="stat__value">{d.backtest.rep_c > 0 ? `${n(d.backtest.caught)}/${n(d.backtest.rep_c)}` : '—'}</p>
                <p className="stat__hint">
                  {d.backtest.rep_c > 0
                    ? `เคสที่ติด C ใน REP${d.backtest.caught_block !== undefined ? ` (ชุดห้ามส่งจับได้ ${n(d.backtest.caught_block)})` : ''} · รหัสที่ยังจับไม่ได้: ${d.backtest.uncaught_codes.map((u) => `${u.code} (${n(u.cases)})`).join(', ') || '—'}`
                    : 'ยังไม่มีเคสที่ติด C ใน REP ช่วงนี้'}
                </p>
              </div>
            )}
          </section>

          <section className="card stack" aria-label="ผลแยกตามกฎ">
            <div className="card__head">
              <h2>แยกตามกฎ</h2>
              {d.rules.some((r) => r.cases === 0) && (
                <button type="button" className="btn btn--small btn--secondary" aria-pressed={allRules} onClick={() => setAllRules(!allRules)}>
                  {allRules ? 'ซ่อนกฎที่ผ่านหมด' : `แสดงทุกกฎ (${d.rules.length})`}
                </button>
              )}
            </div>
            {!allRules && !d.rules.some((r) => r.cases > 0) && <p className="muted">เคสที่ตรวจผ่านครบทุกกฎ ({d.rules.length} กฎ)</p>}
            {!allRules && d.rules.some((r) => r.cases > 0) && <p className="muted">แสดงเฉพาะกฎที่มีเคสไม่ผ่าน · อีก {d.rules.filter((r) => r.cases === 0).length} กฎผ่านหมด</p>}
            <div className="table-wrap" hidden={!allRules && !d.rules.some((r) => r.cases > 0)}>
              <table className="data-table data-table--stack data-table--rules">
                <caption className="sr-only">จำนวนเคสที่ไม่ผ่านแต่ละกฎ</caption>
                <thead>
                  <tr>
                    <th scope="col">กฎ</th>
                    <th scope="col">ระดับ</th>
                    <th scope="col">ป้องกันรหัส C</th>
                    <th scope="col" className="num">เคส</th>
                    <th scope="col" className="num">ยอด (บาท)</th>
                    {d.scope === 'all' && <th scope="col" className="num">ตรงกับ C ใน REP</th>}
                    <th scope="col">วิธีแก้</th>
                    <th scope="col">
                      <span className="sr-only">กรอง</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {d.rules.filter((r) => allRules || r.cases > 0 || r.code === rule).map((r) => (
                    <tr key={r.code}>
                      <th scope="row">
                        <span className="mono">{r.code}</span> {r.name}
                      </th>
                      <td data-label="ระดับ" className="cell-s2">
                        <span className={`badge ${levelBadge(r.level)}`}>{LEVEL_LABEL[r.level ?? 'block']}</span>
                      </td>
                      <td data-label="ป้องกันรหัส C" className="muted cell-late-1">{r.c_codes.length > 0 ? r.c_codes.join(', ') : '—'}</td>
                      <td data-label="เคส" className="num cell-s2">{n(r.cases)}</td>
                      <td data-label="ยอด (บาท)" className="num cell-s2">{formatBaht(r.amount)}</td>
                      {d.scope === 'all' && <td data-label="ตรงกับ C ใน REP" className="num">{r.c_codes.length > 0 ? n(r.rep_hits ?? 0) : '—'}</td>}
                      <td data-label="วิธีแก้" className="muted cell-late-2">{r.fix}</td>
                      <td className="actions-cell cell-late-3">
                        {r.cases > 0 && (
                          <button type="button" className={`btn btn--small ${rule === r.code ? 'btn--primary' : 'btn--secondary'}`} aria-pressed={rule === r.code} onClick={() => { setRule(rule === r.code ? '' : r.code); reset() }}>
                            {rule === r.code ? 'แสดงทุกกฎ' : 'ดูเฉพาะกฎนี้'}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="card stack" aria-label="เคสที่ไม่ผ่านการตรวจ">
            <h2>{rule ? `เคสที่ไม่ผ่าน ${rule}${ruleDef ? ` ${ruleDef.name}` : ''}` : 'เคสที่ไม่ผ่านการตรวจ'}</h2>
            {rule ? (
              <p>
                <button type="button" className="btn btn--small btn--secondary" onClick={() => { setRule(''); reset() }}>
                  ล้างตัวกรองกฎ
                </button>
              </p>
            ) : (
              <div className="role-tabs" role="group" aria-label="ระดับที่แสดง">
                {levelTabs.map((t) => (
                  <button key={t.key || 'all'} type="button" className={`role-tab${level === t.key ? ' role-tab--active' : ''}`} aria-pressed={level === t.key} onClick={() => { setLevel(t.key); reset() }}>
                    {t.label}
                    {t.count !== undefined && ` (${n(t.count)})`}
                  </button>
                ))}
              </div>
            )}
            {d.patients_ok === false && <p className="alert alert--warn" role="status">ต่อ HOSxP ไม่ได้ในขณะนี้ จึงยังไม่แสดงชื่อผู้ป่วย</p>}
            {d.total === 0 ? (
              <p className="muted">
                {d.summary.checked === 0
                  ? 'ไม่มีเคสในช่วงนี้ (ดึงเคสได้ที่หน้ารายการเคส)'
                  : level === 'block'
                    ? 'ไม่มีเคสที่ติดกฎห้ามส่ง'
                    : level === 'warn'
                      ? 'ไม่มีเคสที่ต้องตรวจเพิ่ม'
                      : 'ทุกเคสผ่านการตรวจ'}
              </p>
            ) : (
              <>
                <div className="table-wrap">
                  <table className="data-table data-table--stack">
                    <caption className="sr-only">เคสที่ไม่ผ่านกฎตรวจก่อนส่ง</caption>
                    <thead>
                      <tr>
                        <th scope="col">ผู้ป่วย</th>
                        <th scope="col">HN / VN</th>
                        <th scope="col">รับบริการ</th>
                        <th scope="col">สิทธิ</th>
                        <th scope="col" className="num">เบิกกับสิทธิ</th>
                        <th scope="col">ไม่ผ่าน</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.items.map((c) => (
                        <tr key={c.id}>
                          <td data-label="ผู้ป่วย">
                            <button type="button" className="linklike" onClick={() => setOpenId(c.id)} aria-label={`เปิดเคส VN ${c.vn}`}>
                              {c.patient_name || `VN ${c.vn}`}
                            </button>
                          </td>
                          <td data-label="HN / VN" className="mono">
                            {c.hn}
                            <br />
                            <span className="muted">{c.vn}</span>
                          </td>
                          <td data-label="รับบริการ">
                            {formatDate(c.service_dt)} {formatTime(c.service_dt)}
                          </td>
                          <td data-label="สิทธิ">
                            {fundGroupLabel(c.scheme_main, c.scheme_name)}
                            <br />
                            <span className="muted">สิทธิ {c.pttype}</span>
                          </td>
                          <td data-label="เบิกกับสิทธิ" className="num">{formatBaht(c.pay_fund)}</td>
                          <td data-label="ไม่ผ่าน">
                            <ul className="fund-list">
                              {c.failures.map((f) => (
                                <li key={f.code}>
                                  <span className={`badge ${levelBadge(f.level)}`}>
                                    {f.code} {LEVEL_LABEL[f.level ?? 'block']}
                                  </span>{' '}
                                  {f.name}
                                  <br />
                                  <span className="muted">{f.reason}</span>
                                </li>
                              ))}
                            </ul>
                            {c.error_code && c.error_code !== '-' && <span className="muted">REP: {c.error_code}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <Pager
                  page={page}
                  pageSize={pageSize}
                  total={d.total}
                  onPage={(p) => {
                    setPage(p)
                    window.scrollTo?.({ top: 0 })
                  }}
                  onPageSize={(s) => {
                    setPageSize(s)
                    setPage(0)
                  }}
                />
              </>
            )}
          </section>
        </>
      )}

      {openId !== null && <CaseModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}
