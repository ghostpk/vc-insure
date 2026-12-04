import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BarChart, type BarDatum } from '@/components/BarChart'
import { api, ApiError, type SessionStatus, type UsageSession, type UsageStats } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

type Metric = 'users' | 'logins' | 'requests' | 'failed'

const METRICS: { id: Metric; label: string; unit: string }[] = [
  { id: 'users', label: 'ผู้ใช้ไม่ซ้ำ', unit: 'คน' },
  { id: 'logins', label: 'เข้าสู่ระบบ', unit: 'ครั้ง' },
  { id: 'requests', label: 'คำขอใช้งาน', unit: 'ครั้ง' },
  { id: 'failed', label: 'เข้าไม่สำเร็จ', unit: 'ครั้ง' },
]

const RANGES = [7, 30, 90] as const

/** ชื่อ action ของ back-end → ข้อความไทยที่เจ้าหน้าที่เข้าใจ */
const ACTION_LABEL: Record<string, string> = {
  codes: 'ค้นรหัส C / DENY',
  code_summary: 'ดูสรุปรหัส',
  code_save: 'แก้/เพิ่มรหัส',
  users: 'ดูรายชื่อผู้ใช้',
  user_save: 'เพิ่ม/แก้ผู้ใช้',
  user_unlock: 'ปลดล็อกบัญชี',
  his_user: 'ค้นชื่อใน HIS',
  his_users: 'ค้นรายชื่อผู้ใช้ใน HIS',
  unsent: 'เคสที่ยังไม่มีผล REP',
  monthly: 'สรุปรายเดือนตามปีงบ',
  pre_audit: 'ตรวจก่อนส่ง',
  schemes: 'ดูรายการสิทธิ',
  scheme_save: 'เพิ่ม/แก้สิทธิ',
  pttype_map: 'ดูการจับคู่สิทธิ',
  pttype_sync: 'ดึงสิทธิจาก HIS',
  pttype_save: 'จับคู่สิทธิ',
  audit_log: 'ดูบันทึกการใช้งาน',
  change_password: 'เปลี่ยนรหัสผ่าน',
  usage_stats: 'ดูสถิติการใช้งาน',
  usage_sessions: 'ดูประวัติการเข้าใช้',
}

const STATUS: Record<SessionStatus, { label: string; badge: string }> = {
  active: { label: 'ใช้งานอยู่', badge: 'badge--success' },
  logout: { label: 'ออกจากระบบเอง', badge: 'badge--neutral' },
  idle: { label: 'ถูกตัด (ไม่ใช้งาน)', badge: 'badge--admin' },
  max: { label: 'ถูกตัด (ครบเวลา)', badge: 'badge--admin' },
  revoked: { label: 'ถูกยกเลิก', badge: 'badge--danger' },
}

const THAI_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']

/** '2026-11-18' → { short: '18', full: '18 พ.ย. 2569' } */
function dayLabel(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return { short: `${d}`, full: `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`, month: THAI_MONTHS[m - 1] }
}

/** 135 นาที → '2 ชม. 15 นาที' */
function duration(minutes: number): string {
  if (minutes < 1) return 'น้อยกว่า 1 นาที'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return h > 0 ? `${h} ชม. ${m} นาที` : `${m} นาที`
}

/** User-Agent → "Chrome · Windows" แบบหยาบๆ พอให้แยกอุปกรณ์ได้ */
function device(ua: string): string {
  if (!ua) return '—'
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'อื่นๆ'
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} · ${os}` : browser
}

function sessionMinutes(s: UsageSession): number {
  const a = Date.parse(s.login_at.replace(' ', 'T'))
  const b = Date.parse(s.last_seen_at.replace(' ', 'T'))
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 60000)) : 0
}

export function UsagePage() {
  const [days, setDays] = useState<(typeof RANGES)[number]>(30)
  const [metric, setMetric] = useState<Metric>('users')
  const [userFilter, setUserFilter] = useState('')
  const [shown, setShown] = useState(20)

  const stats = useQuery({ queryKey: ['usage-stats', days], queryFn: () => api.get<UsageStats>('usage_stats', { t: days }), placeholderData: (p) => p })
  const sessions = useQuery({
    queryKey: ['usage-sessions', userFilter],
    queryFn: () => api.get<UsageSession[]>('usage_sessions', { t: userFilter, limit: 100 }),
    placeholderData: (p) => p,
  })

  const s = stats.data
  const metricInfo = METRICS.find((m) => m.id === metric)!

  const daily: BarDatum[] = useMemo(
    () =>
      (s?.daily ?? []).map((d) => {
        const l = dayLabel(d.date)
        return { label: l.short, value: d[metric], title: `${l.full}: ${d[metric].toLocaleString('th-TH')} ${metricInfo.unit}` }
      }),
    [s, metric, metricInfo.unit],
  )
  const hourly: BarDatum[] = useMemo(
    () =>
      (s?.hourly ?? []).map((h) => ({
        label: String(h.hour).padStart(2, '0'),
        value: h.requests,
        title: `${String(h.hour).padStart(2, '0')}:00–${String(h.hour).padStart(2, '0')}:59 น.: ${h.requests.toLocaleString('th-TH')} คำขอ`,
      })),
    [s],
  )

  const tiles = s
    ? [
        { label: 'ใช้งานอยู่ตอนนี้', value: s.summary.active_users, unit: 'คน', hint: `${s.summary.active_now} เซสชัน` },
        { label: 'เข้าสู่ระบบวันนี้', value: s.summary.logins_today, unit: 'ครั้ง', hint: `${s.summary.users_today} คนไม่ซ้ำ` },
        { label: 'ผู้ใช้ไม่ซ้ำ 7 วัน', value: s.summary.users_7d, unit: 'คน', hint: `30 วัน: ${s.summary.users_30d} คน` },
        { label: 'คำขอใช้งานวันนี้', value: s.summary.requests_today, unit: 'ครั้ง', hint: 'ไม่นับการเปิดแอป' },
        { label: 'เข้าไม่สำเร็จวันนี้', value: s.summary.failed_today, unit: 'ครั้ง', hint: 'รหัสผิด / ยังไม่ได้เพิ่มชื่อ' },
      ]
    : []

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ตั้งค่า · เฉพาะผู้ดูแลสูงสุด</p>
        <h1>สถิติการใช้งาน</h1>
      </header>

      {s && (
        <p className="notice" role="note">
          เซสชันถูกตัดเมื่อไม่มีการใช้งานเกิน <strong>{s.session_rules.idle_minutes} นาที</strong> หรือใช้งานครบ{' '}
          <strong>{s.session_rules.max_hours} ชั่วโมง</strong> นับจากเข้าสู่ระบบ · เก็บประวัติ {s.session_rules.retention_days} วัน · บันทึกเฉพาะชื่อผู้ใช้
          สิ่งที่เรียกใช้ และ IP — ไม่มีข้อมูลผู้ป่วย
        </p>
      )}

      {stats.isError && (
        <p className="alert alert--error" role="alert">
          {stats.error instanceof ApiError ? stats.error.message : 'โหลดสถิติไม่สำเร็จ'}
        </p>
      )}

      <section className="toolbar" aria-label="ช่วงเวลา">
        <div className="role-tabs" role="group" aria-label="ช่วงเวลาย้อนหลัง">
          {RANGES.map((r) => (
            <button key={r} type="button" className={`role-tab${days === r ? ' role-tab--active' : ''}`} aria-pressed={days === r} onClick={() => setDays(r)}>
              {r} วัน
            </button>
          ))}
        </div>
      </section>

      <section className="stat-grid" aria-label="ภาพรวม">
        {tiles.map((t) => (
          <div key={t.label} className="stat">
            <p className="stat__label">{t.label}</p>
            <p className="stat__value">
              {t.value.toLocaleString('th-TH')} <span className="stat__unit">{t.unit}</span>
            </p>
            <p className="stat__hint">{t.hint}</p>
          </div>
        ))}
      </section>

      <section className="card" aria-labelledby="h-daily">
        <div className="card__head">
          <h2 id="h-daily">รายวัน · {metricInfo.label}</h2>
          <div className="role-tabs" role="group" aria-label="เลือกตัวชี้วัด">
            {METRICS.map((m) => (
              <button key={m.id} type="button" className={`role-tab${metric === m.id ? ' role-tab--active' : ''}`} aria-pressed={metric === m.id} onClick={() => setMetric(m.id)}>
                {m.label}
              </button>
            ))}
          </div>
        </div>
        {daily.length > 0 && (
          <>
            <BarChart data={daily} ariaLabel={`${metricInfo.label}รายวัน ย้อนหลัง ${days} วัน`} labelEvery={days <= 7 ? 1 : days <= 30 ? 3 : 7} />
            <details className="chart-table">
              <summary>ดูเป็นตาราง</summary>
              <div className="table-wrap">
                <table className="data-table">
                  <caption className="sr-only">สถิติรายวันย้อนหลัง {days} วัน</caption>
                  <thead>
                    <tr>
                      <th scope="col">วันที่</th>
                      <th scope="col">เข้าสู่ระบบ</th>
                      <th scope="col">ผู้ใช้ไม่ซ้ำ</th>
                      <th scope="col">คำขอ</th>
                      <th scope="col">เข้าไม่สำเร็จ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...(s?.daily ?? [])].reverse().map((d) => (
                      <tr key={d.date}>
                        <th scope="row">{dayLabel(d.date).full}</th>
                        <td>{d.logins}</td>
                        <td>{d.users}</td>
                        <td>{d.requests}</td>
                        <td>{d.failed}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="h-hourly">
        <h2 id="h-hourly">ช่วงเวลาที่ใช้งาน (รวมทุกวันในช่วงที่เลือก)</h2>
        <p className="muted" style={{ marginTop: 0 }}>จำนวนคำขอตามชั่วโมงของวัน — ดูว่าเจ้าหน้าที่ใช้ระบบช่วงไหนมากที่สุด</p>
        {hourly.length > 0 && <BarChart data={hourly} ariaLabel="จำนวนคำขอตามชั่วโมง" labelEvery={2} height={150} />}
      </section>

      <div className="two-col">
        <section aria-labelledby="h-users">
          <h2 id="h-users">ผู้ใช้ที่ใช้งานมากสุด</h2>
          <div className="table-wrap">
            <table className="data-table data-table--stack">
              <caption className="sr-only">ผู้ใช้ที่ใช้งานมากสุด ย้อนหลัง {days} วัน</caption>
              <thead>
                <tr>
                  <th scope="col">ผู้ใช้</th>
                  <th scope="col">เข้าสู่ระบบ</th>
                  <th scope="col">คำขอ</th>
                  <th scope="col">เวลารวม</th>
                  <th scope="col">ล่าสุด</th>
                </tr>
              </thead>
              <tbody>
                {s?.top_users.map((u) => (
                  <tr key={u.username}>
                    <td>
                      <button type="button" className="linklike" onClick={() => {
                          setUserFilter(u.username)
                          setShown(20)
                        }} aria-label={`ดูประวัติการเข้าใช้ของ ${u.username}`}>
                        <strong>{u.username}</strong>
                      </button>
                      {u.fullname && <span className="muted"> {u.fullname}</span>}
                    </td>
                    <td data-label="เข้าสู่ระบบ">{u.logins}</td>
                    <td data-label="คำขอ">{u.requests.toLocaleString('th-TH')}</td>
                    <td data-label="เวลารวม">{duration(u.minutes)}</td>
                    <td className="muted nowrap" data-label="ล่าสุด">{formatDateTime(u.last_seen)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="h-actions">
          <h2 id="h-actions">สิ่งที่ใช้มากสุด</h2>
          <div className="table-wrap">
            <table className="data-table data-table--stack">
              <caption className="sr-only">สิ่งที่เรียกใช้มากสุด ย้อนหลัง {days} วัน</caption>
              <thead>
                <tr>
                  <th scope="col">รายการ</th>
                  <th scope="col">คำขอ</th>
                  <th scope="col">ผู้ใช้</th>
                </tr>
              </thead>
              <tbody>
                {s?.top_actions.map((a) => (
                  <tr key={a.action}>
                    <td>{ACTION_LABEL[a.action] ?? a.action}</td>
                    <td data-label="คำขอ">{a.requests.toLocaleString('th-TH')}</td>
                    <td data-label="ผู้ใช้">{a.users}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section aria-labelledby="h-sessions">
        <div className="toolbar">
          <div>
            <h2 id="h-sessions" style={{ margin: 0 }}>ประวัติการเข้าสู่ระบบ</h2>
            <p className="muted" style={{ margin: 0 }}>{userFilter ? `ของ ${userFilter}` : 'ล่าสุด 100 ครั้ง ทุกคน'}</p>
          </div>
          {userFilter && (
            <button type="button" className="btn btn--secondary btn--small" onClick={() => {
                setUserFilter('')
                setShown(20)
              }}>
              ดูทุกคน
            </button>
          )}
        </div>
        <div className="table-wrap" aria-busy={sessions.isFetching}>
          <table className="data-table data-table--stack">
            <caption className="sr-only">ประวัติการเข้าสู่ระบบ</caption>
            <thead>
              <tr>
                <th scope="col">ผู้ใช้</th>
                <th scope="col">เข้าสู่ระบบ</th>
                <th scope="col">ใช้งานล่าสุด</th>
                <th scope="col">นาน</th>
                <th scope="col">คำขอ</th>
                <th scope="col">สถานะ</th>
                <th scope="col">อุปกรณ์ / IP</th>
              </tr>
            </thead>
            <tbody>
              {sessions.data?.slice(0, shown).map((x, i) => (
                <tr key={`${x.username}-${x.login_at}-${i}`}>
                  <td>
                    <strong>{x.username}</strong>
                    {x.fullname && <span className="muted"> {x.fullname}</span>}
                  </td>
                  <td data-label="เข้าสู่ระบบ">{formatDateTime(x.login_at)}</td>
                  <td className="muted" data-label="ใช้งานล่าสุด">{formatDateTime(x.last_seen_at)}</td>
                  <td data-label="นาน">{duration(sessionMinutes(x))}</td>
                  <td data-label="คำขอ">{x.request_count.toLocaleString('th-TH')}</td>
                  <td data-label="สถานะ">
                    <span className={`badge ${STATUS[x.status].badge}`}>{STATUS[x.status].label}</span>
                  </td>
                  <td className="muted" data-label="อุปกรณ์ / IP">
                    {device(x.user_agent)} · {x.ip || '—'}
                  </td>
                </tr>
              ))}
              {sessions.data?.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">ยังไม่มีประวัติการเข้าสู่ระบบ</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {sessions.data && sessions.data.length > shown && (
          <p style={{ textAlign: 'center' }}>
            <button type="button" className="btn btn--secondary btn--auto" onClick={() => setShown((n) => n + 20)}>
              แสดงเพิ่ม (อีก {sessions.data.length - shown} รายการ)
            </button>
          </p>
        )}
      </section>
    </div>
  )
}
