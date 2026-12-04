import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { DashInsights } from '@/components/DashInsights'
import { MonthlyCharts } from '@/components/MonthlyCharts'
import { IconArrowRight, IconChart, IconClock, IconShieldCheck, IconUpload } from '@/components/icons'
import { api, ApiError, type CaseChangesSummary, type FundSummary, type MonthlySummary, type PreAudit, type UnsentSummary } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatBaht, formatDate } from '@/lib/format'
import { hasRole, ROLE_LABEL } from '@/lib/roles'
import { visibleMenu } from '@/menu'

const n = (v: number) => v.toLocaleString('th-TH')
const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toLocaleString('th-TH', { maximumFractionDigits: 1 })}%` : '—')

function ymd(d: Date): string {
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** หน้าแรก = แดชบอร์ด: ภาพรวมปีงบ · สิ่งที่ต้องจัดการ · กราฟรายเดือน (ยอดรวมเท่านั้น ไม่มีข้อมูลระบุตัวผู้ป่วย) */
export function HomePage() {
  const { user } = useAuth()
  const isStaff = hasRole(user?.role, 'staff')
  const monthly = useQuery({ queryKey: ['monthly', null, ''], queryFn: () => api.get<MonthlySummary>('monthly') })
  const unsent = useQuery({ queryKey: ['unsent', '', ''], queryFn: () => api.get<UnsentSummary>('unsent') })
  const rep = useQuery({ queryKey: ['fund-summary', null], queryFn: () => api.get<FundSummary>('fund_summary') })
  const changes = useQuery({ queryKey: ['case-changes'], enabled: isStaff, queryFn: () => api.get<CaseChangesSummary>('case_changes') })
  const now = new Date()
  const audit = useQuery({
    queryKey: ['pre-audit-home', ymd(now)],
    enabled: isStaff,
    queryFn: () => api.get<PreAudit>('pre_audit', { from: ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), to: ymd(now), t: 'pending', s: 1 }),
  })
  if (!user) return null

  const m = monthly.data
  const t = m?.totals
  const curYm = m ? m.today.slice(0, 7) : ''
  const cur = m?.months.find((x) => x.month === curYm)
  const prev = m && cur ? m.months[m.months.indexOf(cur) - 1] : undefined
  const u = unsent.data
  const nextDeadline = u?.deadlines[0]
  const urgent = nextDeadline ? nextDeadline.days_left <= 30 : false
  const repData = rep.data
  const repNeedFix = repData ? repData.by_status.error + repData.by_status.denied : 0
  const a = audit.data

  const tiles = visibleMenu(user.role, { manageUsers: user.can_manage_users })
    .flatMap((g) => g.items)
    .filter((i) => i.slug !== '' && i.ready)

  return (
    <div className="stack stack--lg">
      <section className="hero">
        <div className="hero__layout">
          <div>
            <p className="hero__eyebrow">สวัสดี {user.fullname}</p>
            <h1>VC-Insure</h1>
            <p className="muted">ติดตามการเบิกจ่ายสิทธิ UC ของโรงพยาบาลวชิระภูเก็ต ตั้งแต่ตัดบิลจนได้เงิน</p>
            <div className="hero__meta">
              <span className="chip chip--on-dark">{ROLE_LABEL[user.role]}</span>
            </div>
          </div>
          <div className="hero__actions">
            {isStaff ? (
              <>
                <Link to="/cases" className="btn btn--primary btn--small">
                  เปิดรายการเคส
                  <IconArrowRight />
                </Link>
                <Link to="/rep-upload" className="btn btn--ghost-light btn--small">
                  <IconUpload />
                  อัปโหลด REP
                </Link>
              </>
            ) : (
              <Link to="/funds" className="btn btn--primary btn--small">
                ดูผลรายกองทุน
                <IconArrowRight />
              </Link>
            )}
          </div>
        </div>
      </section>

      <section aria-labelledby="h-todo" className="stack">
        <h2 id="h-todo" className="dash-h">ต้องจัดการ / ติดตาม</h2>
        <div className="info-row info-row--dense">
          <div className={`info-card ${nextDeadline && (nextDeadline.days_left < 0 || urgent) ? 'info-card--urgent' : 'info-card--gold'}`}>
            <span className="info-card__icon" aria-hidden="true">
              <IconClock />
            </span>
            <div className="info-card__body">
              <div className="info-card__top">
                <h3 className="info-card__title">กำหนดส่งเบิก{nextDeadline ? ` ปีงบ ${nextDeadline.fiscal_year_be}` : ''}</h3>
                {nextDeadline && (nextDeadline.days_left < 0 ? <span className="badge badge--danger">เลยกำหนด</span> : urgent ? <span className="badge badge--danger">ใกล้ครบกำหนด</span> : null)}
              </div>
              {unsent.isLoading && <p className="muted">กำลังโหลด…</p>}
              {unsent.isError && <p className="muted">{unsent.error instanceof ApiError ? unsent.error.message : 'โหลดข้อมูลไม่ได้'}</p>}
              {u && !nextDeadline && <p className="info-card__value">ไม่มีเคสค้างส่ง</p>}
              {nextDeadline && (
                <>
                  <p className="info-card__value">{nextDeadline.days_left < 0 ? `เลยมา ${n(-nextDeadline.days_left)} วัน` : `เหลือ ${n(nextDeadline.days_left)} วัน`}</p>
                  <p className="muted info-card__hint">
                    ส่งได้ถึง {formatDate(nextDeadline.deadline)} · ยังไม่มีผล REP {n(nextDeadline.cases)} เคส {formatBaht(nextDeadline.amount)} บาท
                  </p>
                </>
              )}
              <Link to="/unsent" className="info-card__link">
                ดูเคสที่ยังไม่มีผล REP
                <IconArrowRight />
              </Link>
            </div>
          </div>

          <div className={`info-card ${u && u.totals.likely_missed > 0 ? 'info-card--urgent' : 'info-card--accent'}`}>
            <span className="info-card__icon" aria-hidden="true">
              <IconChart />
            </span>
            <div className="info-card__body">
              <h3 className="info-card__title">น่าจะหลุดการส่ง</h3>
              {unsent.isLoading && <p className="muted">กำลังโหลด…</p>}
              {u && (
                <>
                  <p className="info-card__value">{formatBaht(u.totals.likely_missed_amount)} ฿</p>
                  <p className="muted info-card__hint">
                    {n(u.totals.likely_missed)} เคส · รับบริการก่อน {u.rep.horizon ? formatDate(u.rep.horizon) : '—'} แต่ยังไม่มีผล REP
                  </p>
                </>
              )}
              <Link to="/unsent" className="info-card__link">
                ดูรายละเอียด
                <IconArrowRight />
              </Link>
            </div>
          </div>

          <div className={`info-card ${repNeedFix > 0 ? 'info-card--urgent' : 'info-card--accent'}`}>
            <span className="info-card__icon" aria-hidden="true">
              <IconShieldCheck />
            </span>
            <div className="info-card__body">
              <h3 className="info-card__title">เคสที่ติดจาก REP</h3>
              {rep.isLoading && <p className="muted">กำลังโหลด…</p>}
              {rep.isError && <p className="muted">{rep.error instanceof ApiError ? rep.error.message : 'โหลดข้อมูลไม่ได้'}</p>}
              {repData && repData.files.length === 0 && <p className="info-card__value">ยังไม่มีไฟล์ REP</p>}
              {repData && repData.files.length > 0 && (
                <>
                  <p className="info-card__value">{n(repNeedFix)} เคสต้องแก้</p>
                  <p className="muted info-card__hint">
                    ปีงบ {repData.fy}: {n(repData.totals.cases)} เคสใน {n(repData.files.length)} ไฟล์ · ชดเชย {formatBaht(repData.totals.paid)} บาท ({pct(repData.totals.paid, repData.totals.claim)} ของที่ส่งเบิก)
                  </p>
                </>
              )}
              <Link to={repNeedFix > 0 && isStaff ? '/rep-issues' : '/funds'} className="info-card__link">
                {repNeedFix > 0 && isStaff ? 'ดูเคสที่ต้องแก้ไข' : 'ดูผลรายกองทุน'}
                <IconArrowRight />
              </Link>
            </div>
          </div>

          {isStaff && (
            <div className={`info-card ${changes.data && changes.data.cases > 0 ? 'info-card--urgent' : 'info-card--accent'}`}>
              <span className="info-card__icon" aria-hidden="true">
                <IconShieldCheck />
              </span>
              <div className="info-card__body">
                <h3 className="info-card__title">แก้หลังส่งเบิก</h3>
                {changes.isLoading && <p className="muted">กำลังโหลด…</p>}
                {changes.isError && <p className="muted">{changes.error instanceof ApiError ? changes.error.message : 'โหลดข้อมูลไม่ได้'}</p>}
                {changes.data && (
                  <>
                    <p className="info-card__value">{n(changes.data.cases)} visit</p>
                    <p className="muted info-card__hint">
                      {changes.data.cases > 0
                        ? `ส่งไปแล้วแต่ข้อมูลใน HOSxP ถูกแก้ภายหลัง รอตรวจ · ตรวจพบล่าสุด ${changes.data.last_changed ? formatDate(changes.data.last_changed) : '—'}`
                        : 'ไม่มีเคสที่แก้หลังส่งและรอตรวจ'}
                    </p>
                  </>
                )}
                <Link to={`/cases?tab=changed&from=${m?.from ?? ymd(new Date(now.getFullYear() - 1, 9, 1))}&to=${ymd(now)}`} className="info-card__link">
                  ดูเคสที่แก้หลังส่ง
                  <IconArrowRight />
                </Link>
              </div>
            </div>
          )}

          {isStaff && (
            <div className={`info-card ${a && a.summary.blocked > 0 ? 'info-card--urgent' : 'info-card--accent'}`}>
              <span className="info-card__icon" aria-hidden="true">
                <IconShieldCheck />
              </span>
              <div className="info-card__body">
                <h3 className="info-card__title">ตรวจก่อนส่ง (7 วันล่าสุด)</h3>
                {audit.isLoading && <p className="muted">กำลังโหลด…</p>}
                {audit.isError && <p className="muted">{audit.error instanceof ApiError ? audit.error.message : 'โหลดข้อมูลไม่ได้'}</p>}
                {a && (
                  <>
                    <p className="info-card__value">ห้ามส่ง {n(a.summary.blocked)} · ควรตรวจ {n(a.summary.warned ?? 0)}</p>
                    <p className="muted info-card__hint">จาก {n(a.summary.checked)} เคสที่ยังไม่มีผล REP · ยอดที่ค้างเพราะต้องแก้ {formatBaht(a.summary.blocked_amount)} บาท</p>
                  </>
                )}
                <Link to="/pre-submit" className="info-card__link">
                  ไปหน้าตรวจก่อนส่ง
                  <IconArrowRight />
                </Link>
              </div>
            </div>
          )}
        </div>
      </section>

      <section aria-labelledby="h-fy" className="stack">
        <div className="section-row">
          <h2 id="h-fy" className="dash-h">ภาพรวมปีงบ {m?.fy_be ?? ''}</h2>
          <Link to="/monthly" className="info-card__link">
            ดูรายเดือน/รายวัน
            <IconArrowRight />
          </Link>
        </div>
        {monthly.isLoading && <p className="muted">กำลังโหลด…</p>}
        {monthly.isError && (
          <p className="alert alert--error" role="alert">
            โหลดสรุปปีงบไม่สำเร็จ{monthly.error instanceof ApiError ? `: ${monthly.error.message}` : ''}
          </p>
        )}
        {m && m.rep_linked === false && (
          <p className="alert alert--warn" role="status">
            อ่านผล REP ไม่ได้ ยอด "ส่งเบิกแล้ว" และ "ได้รับชดเชย" จึงเป็น 0 — ตรวจว่ารัน migration 006 (คอลัมน์ case_id ของตาราง insure_claim_result) บนฐานข้อมูลแล้ว
          </p>
        )}
        {m && t && (
          <>
            <section className="stat-grid" aria-label={`ตัวเลขปีงบ ${m.fy_be}`}>
              <div className="stat stat--primary">
                <p className="stat__label">ผู้ใช้บริการ</p>
                <p className="stat__value">{n(t.visits)} ครั้ง</p>
                <p className="stat__hint">
                  {n(t.patients)} คน{cur && prev ? ` · เดือนนี้ ${n(cur.visits)} (เดือนก่อน ${n(prev.visits)})` : ''}
                </p>
              </div>
              <div className={`stat ${t.visits - t.with_rep > 0 ? 'stat--warn' : 'stat--success'}`}>
                <p className="stat__label">ยังไม่ได้ส่งเบิก (ยังไม่มีผล REP)</p>
                <p className="stat__value">{n(t.visits - t.with_rep)} visit</p>
                <p className="stat__hint">
                  {pct(t.visits - t.with_rep, t.visits)} ของ visit ทั้งหมด · ยอดควรเบิก {formatBaht(t.unsent_amount)} บาท{u && u.totals.likely_missed > 0 ? ` · น่าจะหลุดการส่ง ${n(u.totals.likely_missed)} visit` : ''}
                </p>
              </div>
              <div className="stat stat--primary">
                <p className="stat__label">ควรเบิก (บาท)</p>
                <p className="stat__value">{formatBaht(t.expected)}</p>
                <p className="stat__hint">ยังไม่มีผล REP {formatBaht(t.unsent_amount)} บาท</p>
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
            {t.visits === 0 && <p className="muted">ยังไม่มีเคสที่ดึงจาก HOSxP ในปีงบนี้ (ดึงได้ที่หน้า "รายการเคส")</p>}
            <MonthlyCharts months={m.months} fy={m.fy_be} />
          </>
        )}
      </section>

      {m && <DashInsights fy={m.fy_be} months={m.months} unsent={u} audit={a} rep={repData} isStaff={isStaff} />}

      <section aria-labelledby="h-tiles" className="stack dash-tiles">
        <h2 id="h-tiles" className="dash-h">ทางลัด</h2>
        <ul className="tile-list">
          {tiles.map((x) => (
            <li key={x.slug}>
              <Link to={`/${x.slug}`} className="tile">
                <span className="tile__icon" aria-hidden="true">
                  <x.icon />
                </span>
                <span className="tile__body">
                  <span className="tile__name">{x.label}</span>
                </span>
                <IconArrowRight className="tile__go" />
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
