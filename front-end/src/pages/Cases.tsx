import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { Modal } from '@/components/Modal'
import { Pager } from '@/components/Pager'
import { ThaiDatePicker } from '@/components/ThaiDatePicker'
import { RepMatchBanner } from '@/components/RepMatchBanner'
import { IconSearch } from '@/components/icons'
import { useAuth } from '@/lib/auth'
import { hasRole } from '@/lib/roles'
import { api, ApiError, type CaseCid, type CaseDetail, type CaseList, type CaseListStatus, type CaseRow, type FundSuggestion, type SyncResult, type VisitDetail } from '@/lib/api'
import { AUDIT_RULE_HINT, CHANGE_FIELD_LABEL, formatAuditTooltip, LEVEL_LABEL, levelBadge } from '@/lib/audit'
import { formatBaht, formatDate, formatDateTime, formatTime } from '@/lib/format'

/** ดึงจาก HOSxP ครั้งเดียวได้ไม่เกินกี่วัน — หน้าเว็บแบ่งส่งทีละ SYNC_CHUNK_DAYS วัน (ตัวกลางหมดเวลา 60 วินาทีต่อคำขอ) จึงดึงช่วงยาวได้ */
/** สถานะการชำระของรายการใน HOSxP (opitemrece.paidst) */
const PAIDST: Record<string, string> = { '01': 'จ่ายเอง (เบิกได้)', '02': 'ลูกหนี้สิทธิ', '03': 'จ่ายเอง (เบิกไม่ได้)' }

const MAX_SYNC_DAYS = 31
const SYNC_CHUNK_DAYS = 3
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** แบ่ง [from, to] เป็นช่วงละไม่เกิน n วัน (เรียงจากเก่าไปใหม่) */
export function splitRange(from: string, to: string, n: number): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = []
  const end = new Date(to + 'T00:00:00')
  for (let s = new Date(from + 'T00:00:00'); s <= end; s = new Date(s.getFullYear(), s.getMonth(), s.getDate() + n)) {
    const e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + n - 1)
    out.push({ from: ymd(s), to: ymd(e > end ? end : e) })
  }
  return out
}

type Tab = 'all' | CaseListStatus | 'overdue' | 'underclaimed' | 'changed'
const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'ทั้งหมด' },
  { id: 'pending', label: 'ยังไม่มีผล REP' },
  { id: 'overdue', label: 'ค้างเกิน 15 วัน' },
  { id: 'passed', label: 'ผ่าน' },
  { id: 'partial', label: 'จ่าย 0 บางรายการ' },
  { id: 'denied', label: 'ถูก DENY' },
  { id: 'error', label: 'ติดรหัส C' },
  { id: 'underclaimed', label: 'เบิกต่ำกว่าสิทธิ' },
  { id: 'changed', label: 'แก้หลังส่งเบิก' },
]
const STATUS: Record<CaseListStatus, { label: string; badge: string }> = {
  pending: { label: 'ยังไม่มีผล REP', badge: 'badge--neutral' },
  error: { label: 'ติดรหัส C', badge: 'badge--danger' },
  denied: { label: 'ถูก DENY', badge: 'badge--danger' },
  partial: { label: 'จ่าย 0 บางรายการ', badge: 'badge--admin' },
  passed: { label: 'ผ่าน', badge: 'badge--success' },
}

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
function shiftDays(base: Date, delta: number): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta)
  return ymd(d)
}
/** จำนวนวันรวมวันปลายทาง (ช่วงที่ผิดรูปแบบ = NaN) */
export function spanDays(from: string, to: string): number {
  const a = Date.parse(from + 'T00:00:00')
  const b = Date.parse(to + 'T00:00:00')
  return Math.round((b - a) / 86400000) + 1
}
/** กลุ่มกองทุนที่ผู้ป่วยอยู่ (จากสิทธิหลักที่ตั้งไว้) — ชื่อสั้นที่ทีมเคลมเรียกกัน · ไม่รู้จัก = ใช้ชื่อที่ตั้งในระบบ หรือรหัส */
const FUND_GROUP: Record<string, string> = {
  UCS: 'UC บัตรทอง',
  WEL: 'UC (WEL)',
  SSS: 'ประกันสังคม',
  OFC: 'ข้าราชการ',
  LGO: 'อปท.',
  BKK: 'กทม.',
  FWF: 'ต่างด้าว',
}
export function fundGroupLabel(main: string, name?: string | null): string {
  if (!main) return 'ยังไม่จัดกลุ่ม'
  return FUND_GROUP[main] ?? (name ? name : main)
}
const MATCH_METHOD: Record<string, string> = {
  seq_hn: 'เลข VN + HN ตรงกัน',
  pid_time: 'เลขบัตร + วันที่ + เวลารับบริการ (ถึงนาที)',
  pid_date: 'เลขบัตร + วันที่รับบริการ',
}

const SUGGEST: Record<FundSuggestion['status'], { label: string; badge: string }> = {
  likely: { label: 'เข้าเงื่อนไข', badge: 'badge--success' },
  check: { label: 'ตรวจเพิ่ม', badge: 'badge--admin' },
  info: { label: 'ข้อมูล', badge: 'badge--neutral' },
}

/** กองทุนที่น่าจะส่งเบิกได้ — ป้ายต่อกองทุน (ข้อความกำกับสถานะเสมอ ไม่ใช้สีอย่างเดียว) เหตุผลอยู่ใน tooltip และรายละเอียดเคส */
function FundSuggestions({ funds }: { funds: FundSuggestion[] }) {
  if (!funds || funds.length === 0) return <span className="muted">ไม่พบกองทุนเฉพาะ</span>
  return (
    <ul className="fund-list">
      {funds.map((f) => (
        <li key={f.code} title={f.reason}>
          <span className={`badge ${SUGGEST[f.status].badge}`}>{SUGGEST[f.status].label}</span> {f.name}
        </li>
      ))}
    </ul>
  )
}

/** ยอดจ่ายเองรวม = จ่ายเองเบิกได้ + จ่ายเองเบิกไม่ได้ */
function selfPay(x: { pay_self_claimable: number; pay_self_other: number }): number {
  return x.pay_self_claimable + x.pay_self_other
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export function CasesPage() {
  const { user } = useAuth()
  const canSyncRange = hasRole(user?.role, 'lead')
  const qc = useQueryClient()
  const todayDate = new Date()
  const today = ymd(todayDate)
  const yesterday = shiftDays(todayDate, -1)
  const last7 = shiftDays(todayDate, -6)
  const last14 = shiftDays(todayDate, -13)
  const presets = [
    { label: 'วันนี้', from: today, to: today },
    { label: 'เมื่อวาน', from: yesterday, to: yesterday },
    { label: '7 วัน', from: last7, to: today },
    { label: '14 วัน', from: last14, to: today },
  ]

  // เปิดหน้ามาเห็นของ "วันนี้" ทันที · ลิงก์จากหน้าอื่นส่งตัวกรองมาทาง URL ได้ (?from=&to=&tab=&scheme=)
  const [params] = useSearchParams()
  const isYmd = (v: string | null): v is string => v !== null && /^\d{4}-\d{2}-\d{2}$/.test(v) && v <= today
  const initFrom = isYmd(params.get('from')) ? (params.get('from') as string) : today
  const initTo = isYmd(params.get('to')) && (params.get('to') as string) >= initFrom ? (params.get('to') as string) : today
  const initTab = TABS.find((x) => x.id === params.get('tab'))?.id ?? 'all'
  const initScheme = /^([A-Za-z0-9]{1,10}|-)$/.test(params.get('scheme') ?? '') ? (params.get('scheme') as string) : ''
  const [from, setFrom] = useState(initFrom)
  const [to, setTo] = useState(initTo)
  const [tab, setTab] = useState<Tab>(initTab)
  const [scheme, setScheme] = useState(initScheme)
  const [text, setText] = useState(() => (params.get('q') ?? '').slice(0, 50))
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(50)
  const [openId, setOpenId] = useState<number | null>(null)
  const search = useDebounced(text.trim(), 300)

  const rangeOk = Boolean(from) && Boolean(to) && from <= to
  const list = useQuery({
    queryKey: ['cases', from, to, tab, scheme, search, page, pageSize],
    enabled: rangeOk,
    queryFn: () =>
      api.get<CaseList>('cases', { from, to, t: tab === 'all' ? '' : tab, scheme, q: search, limit: pageSize, offset: page * pageSize }),
    placeholderData: (p) => p,
  })

  const onSynced = () => {
    void qc.invalidateQueries({ queryKey: ['cases'] })
  }
  // ดึงของวันนี้ (เจ้าหน้าที่ทุกคน) — เปิดหน้าแล้วดึงอัตโนมัติ 1 ครั้ง · ถ้าเพิ่งมีคนดึงไปแล้วเซิร์ฟเวอร์จะข้ามให้
  const syncToday = useMutation({
    mutationFn: (force: boolean) => api.post<SyncResult>('sync_today', { force }),
    onSuccess: onSynced,
  })
  // ดึงช่วงวันที่ที่เลือก (หัวหน้างานขึ้นไป · ไม่เกิน MAX_SYNC_DAYS วัน) — ส่งทีละช่วงสั้นๆ ต่อกัน ช่วงที่เสร็จแล้วบันทึกเลย
  // ถ้ามีรอบอื่นกำลังดึงอยู่ (เช่น ตัวดึงกลางคืน/คนอื่นกด) รอแล้วลองใหม่ · ช่วงที่ยังข้ามอยู่นับไว้เตือน
  const [rangeProgress, setRangeProgress] = useState<{ done: number; total: number; skipped: number } | null>(null)
  const syncRange = useMutation({
    mutationFn: async () => {
      const chunks = splitRange(from, to, SYNC_CHUNK_DAYS)
      let skipped = 0
      for (let i = 0; i < chunks.length; i++) {
        setRangeProgress({ done: i, total: chunks.length, skipped })
        let r = await api.post<SyncResult>('sync_run', chunks[i])
        for (let t = 0; r.skipped && t < 5; t++) {
          await sleep(4000)
          r = await api.post<SyncResult>('sync_run', chunks[i])
        }
        if (r.skipped) skipped++
      }
      setRangeProgress({ done: chunks.length, total: chunks.length, skipped })
      return { chunks: chunks.length, skipped }
    },
    onSuccess: onSynced,
    onError: onSynced, // ช่วงที่ดึงเสร็จก่อนเกิดข้อผิดพลาดบันทึกไปแล้ว — รีเฟรชรายการ
  })
  const autoRan = useRef(false)
  useEffect(() => {
    if (autoRan.current) return
    autoRan.current = true
    syncToday.mutate(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const busy = syncToday.isPending || syncRange.isPending
  const syncError = syncToday.error ?? syncRange.error
  const span = rangeOk ? spanDays(from, to) : 0
  const tooLong = span > MAX_SYNC_DAYS
  const total = list.data?.total ?? 0
  const sum = list.data?.summary
  const resetPage = () => setPage(0)
  const hasFilters = tab !== 'all' || scheme !== '' || text.trim() !== ''
  const needFixCount = sum ? sum.by_status.error + sum.by_status.denied + sum.by_status.partial : 0
  const pickFixTab = (): Tab => {
    if (!sum) return 'error'
    if (sum.by_status.error > 0) return 'error'
    if (sum.by_status.denied > 0) return 'denied'
    return 'partial'
  }

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">งานเคลม</p>
        <h1>รายการเคส</h1>
      </header>

      <RepMatchBanner />

      <section className="toolbar toolbar--range" aria-label="ช่วงวันที่">
        <div className="preset-group" role="group" aria-label="ช่วงวันที่ด่วน">
          {presets.map((p) => {
            const active = from === p.from && to === p.to
            return (
              <button
                key={p.label}
                type="button"
                className={`preset-btn${active ? ' preset-btn--active' : ''}`}
                aria-pressed={active}
                onClick={() => {
                  setFrom(p.from)
                  setTo(p.to)
                  resetPage()
                }}
              >
                {p.label}
              </button>
            )
          })}
        </div>
        <span className="toolbar__divider" aria-hidden="true" />
        <div className="field__control">
          <ThaiDatePicker id="case-from" label="ตั้งแต่วันที่" value={from} max={to || undefined} onChange={(v) => { setFrom(v); resetPage() }} />
        </div>
        <span aria-hidden="true">ถึง</span>
        <div className="field__control">
          <ThaiDatePicker id="case-to" label="ถึงวันที่" value={to} min={from || undefined} max={today} onChange={(v) => { setTo(v); resetPage() }} />
        </div>
        <button type="button" className="btn btn--secondary btn--auto btn--small" disabled={busy} onClick={() => syncToday.mutate(true)}>
          {syncToday.isPending ? 'กำลังดึงวันนี้…' : 'ดึงวันนี้ใหม่'}
        </button>
        {canSyncRange && (
          <button type="button" className="btn btn--primary btn--auto btn--small" disabled={!rangeOk || tooLong || busy} onClick={() => syncRange.mutate()}>
            {syncRange.isPending ? 'กำลังดึงจาก HOSxP…' : 'ดึงช่วงวันที่ที่เลือก'}
          </button>
        )}
      </section>
      {!rangeOk && <p className="alert alert--error" role="alert">วันที่เริ่มต้องไม่เกินวันที่สิ้นสุด</p>}
      {canSyncRange && rangeOk && tooLong && (
        <p className="muted" role="note">ดึงจาก HOSxP ได้ครั้งละไม่เกิน {MAX_SYNC_DAYS} วัน (ช่วงที่เลือก {span} วัน) — ดูรายการย้อนหลังได้ทุกช่วงที่เคยดึงแล้ว</p>
      )}
      {syncRange.isPending && rangeProgress && (
        <p className="muted" role="status">
          กำลังดึงจาก HOSxP ช่วงที่ {Math.min(rangeProgress.done + 1, rangeProgress.total)} จาก {rangeProgress.total} (ทีละ {SYNC_CHUNK_DAYS} วัน) — ช่วงที่เสร็จแล้วบันทึกเข้าระบบทันที
        </p>
      )}
      {syncRange.isError && rangeProgress && (
        <p className="muted" role="note">ดึงสำเร็จแล้ว {rangeProgress.done} จาก {rangeProgress.total} ช่วง — แก้ปัญหาแล้วกดดึงใหม่ได้ (ช่วงที่เสร็จแล้วไม่ซ้ำ)</p>
      )}
      {syncRange.isSuccess && syncRange.data.skipped > 0 && (
        <p className="alert alert--warn" role="status">
          มี {syncRange.data.skipped} จาก {syncRange.data.chunks} ช่วงที่ยังไม่ได้ดึง เพราะมีรอบอื่นกำลังดึงจาก HOSxP อยู่นานเกินรอ — รอสักครู่แล้วกดดึงใหม่
        </p>
      )}
      {syncToday.isPending && <p className="muted" role="status">กำลังดึงข้อมูลวันนี้จาก HOSxP…</p>}
      {syncError && (
        <p className="alert alert--error" role="alert">{syncError instanceof ApiError ? syncError.message : 'ดึงข้อมูลไม่สำเร็จ'}</p>
      )}
      {list.data && !list.data.patients_ok && (
        <p className="alert alert--warn" role="status">อ่านชื่อ-สกุลจาก HOSxP ไม่ได้ในขณะนี้ — รายการยังแสดงตามปกติ ลองโหลดใหม่ภายหลัง</p>
      )}

      {sum && (
        <div className="stat-grid" aria-label="สรุปตามช่วงวันที่">
          <button
            type="button"
            className={`stat stat--primary${tab === 'all' ? ' stat--active' : ''}`}
            onClick={() => { setTab('all'); resetPage() }}
          >
            <p className="stat__label">เคสทั้งหมด</p>
            <p className="stat__value">{sum.all.toLocaleString('th-TH')}</p>
            <p className="stat__hint">ค่าใช้จ่ายรวม {formatBaht(sum.income)} บาท</p>
          </button>
          <div className="stat stat--success">
            <p className="stat__label">เบิกกับสิทธิ</p>
            <p className="stat__value">{formatBaht(sum.pay_fund)}</p>
            <p className="stat__hint">ลูกหนี้สิทธิ (บาท)</p>
          </div>
          <div className="stat">
            <p className="stat__label">จ่ายเอง</p>
            <p className="stat__value">{formatBaht(selfPay(sum))}</p>
            <p className="stat__hint">เบิกได้ {formatBaht(sum.pay_self_claimable)} · เบิกไม่ได้ {formatBaht(sum.pay_self_other)}</p>
          </div>
          <button
            type="button"
            className={`stat stat--warn${tab === 'pending' ? ' stat--active' : ''}`}
            onClick={() => { setTab('pending'); resetPage() }}
          >
            <p className="stat__label">ยังไม่มีผล REP</p>
            <p className="stat__value">{sum.by_status.pending.toLocaleString('th-TH')}</p>
            <p className="stat__hint">{sum.last_sync ? `ดึงล่าสุด ${formatDateTime(sum.last_sync)}` : 'ยังไม่เคยดึงจาก HOSxP'}</p>
          </button>
          <button
            type="button"
            className={`stat ${needFixCount > 0 ? 'stat--danger' : 'stat--success'}${tab === 'error' || tab === 'denied' || tab === 'partial' ? ' stat--active' : ''}`}
            onClick={() => { setTab(pickFixTab()); resetPage() }}
          >
            <p className="stat__label">ต้องแก้ไข</p>
            <p className="stat__value">{needFixCount.toLocaleString('th-TH')}</p>
            <p className="stat__hint">ติดรหัส C / DENY / จ่าย 0</p>
          </button>
        </div>
      )}

      <section className="toolbar" aria-label="กรองสถานะ สิทธิการรักษา และค้นหา">
        <div className="role-tabs" role="group" aria-label="สถานะเคส">
          {TABS.map((t) => {
            const count =
              !sum || t.id === 'all'
                ? null
                : t.id === 'overdue'
                  ? (sum.overdue_15d ?? null)
                  : t.id === 'underclaimed'
                    ? (sum.underclaimed ?? null)
                    : t.id === 'changed'
                      ? (sum.changed_open ?? null)
                      : sum.by_status[t.id]
            return (
              <button
                key={t.id}
                type="button"
                className={`role-tab${tab === t.id ? ' role-tab--active' : ''}`}
                aria-pressed={tab === t.id}
                onClick={() => { setTab(t.id); resetPage() }}
              >
                {t.label}
                {count !== null ? ` (${count.toLocaleString('th-TH')})` : ''}
              </button>
            )
          })}
        </div>
        <div className="field__control">
          <label htmlFor="case-scheme" className="sr-only">สิทธิการรักษา (กลุ่มสิทธิ)</label>
          <select id="case-scheme" className="field__input" value={scheme} onChange={(e) => { setScheme(e.target.value); resetPage() }}>
            <option value="">ทุกสิทธิการรักษาที่ติดตาม</option>
            {list.data?.schemes.map((s) => (
              <option key={s.scheme_main} value={s.scheme_main}>
                {fundGroupLabel(s.scheme_main, s.name)} · {s.scheme_main} ({s.cases.toLocaleString('th-TH')})
              </option>
            ))}
            {/* ตัวกรองที่ส่งมาทางลิงก์ แต่ไม่อยู่ในรายการสิทธิที่ติดตาม (เช่น ยังไม่จัดกลุ่ม) — ให้ช่องเลือกแสดงตรงกับที่กรองจริง */}
            {scheme !== '' && list.data && !list.data.schemes.some((s) => s.scheme_main === scheme) && (
              <option value={scheme}>{scheme === '-' ? 'ยังไม่จัดกลุ่ม' : scheme}</option>
            )}
          </select>
        </div>
        <div className="toolbar__search field__control">
          <label htmlFor="case-search" className="sr-only">ค้นหา VN, HN, เลขบัตร 13 หลัก หรือรหัสโรค</label>
          <input id="case-search" type="search" className="field__input" placeholder="VN, HN, เลขบัตร 13 หลัก หรือรหัสโรค" value={text} onChange={(e) => { setText(e.target.value); resetPage() }} />
        </div>
        {hasFilters && (
          <button
            type="button"
            className="btn btn--secondary btn--small"
            onClick={() => {
              setTab('all')
              setScheme('')
              setText('')
              resetPage()
            }}
          >
            ล้างตัวกรอง
          </button>
        )}
      </section>

      {list.isError && (
        <p className="alert alert--error" role="alert">{list.error instanceof ApiError ? list.error.message : 'โหลดรายการไม่สำเร็จ'}</p>
      )}

      {list.data && list.data.items.length === 0 ? (
        <div className="empty-card">
          <span className="empty-card__icon"><IconSearch /></span>
          <h2 className="empty-card__title">ไม่พบเคส</h2>
          <p>
            {search || tab !== 'all' || scheme
              ? 'ลองเปลี่ยนตัวกรองหรือคำค้น'
              : syncToday.isPending
                ? 'กำลังดึงข้อมูลจาก HOSxP…'
                : 'ยังไม่มีเคสในช่วงนี้ — ตรวจว่าตั้งสิทธิ "ติดตามเบิก" แล้วที่เมนู ตั้งค่า › สิทธิการรักษา'}
          </p>
        </div>
      ) : (
        <div className="table-wrap" aria-busy={list.isFetching}>
          <table className="data-table data-table--stack data-table--compact data-table--cases">
            <caption className="sr-only">เคสจาก HOSxP {total.toLocaleString('th-TH')} รายการ</caption>
            <thead>
              <tr>
                <th scope="col">ผู้ป่วย</th>
                <th scope="col">HN / VN</th>
                <th scope="col">วันที่รับบริการ</th>
                <th scope="col">เวลา</th>
                <th scope="col">สิทธิการรักษา</th>
                <th scope="col">กองทุนที่ส่งเบิกได้</th>
                <th scope="col" className="num">ค่าใช้จ่ายรวม</th>
                <th scope="col" className="num">เบิกกับสิทธิ</th>
                <th scope="col" className="num">จ่ายเอง</th>
                <th scope="col">สถานะ</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((c) => (
                <CaseTableRow key={c.id} c={c} onOpen={() => setOpenId(c.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pager
        page={page}
        pageSize={pageSize}
        total={total}
        onPage={(p) => {
          setPage(p)
          window.scrollTo?.({ top: 0 })
        }}
        onPageSize={(s) => {
          setPageSize(s)
          setPage(0)
        }}
      />

      {openId !== null && <CaseModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}

/** เลขบัตรแบบปิดบัง + ปุ่ม "ดู" เพื่อเปิดเลขเต็มทีละราย (อ่านสดจาก HOSxP และมีบันทึกว่าใครดู) · เปลี่ยนหน้า/ปิดหน้าต่าง = ซ่อนกลับ */
function CidCell({ id, masked, inline = false }: { id: number; masked: string; inline?: boolean }) {
  const [shown, setShown] = useState<string | null>(null)
  const reveal = useMutation({
    mutationFn: () => api.get<CaseCid>('case_cid', { t: id }),
    onSuccess: (r) => setShown(r.cid_formatted || ''),
  })
  if (!masked && shown === null) return <span className="muted">—</span>
  return (
    <span className={inline ? undefined : 'muted'}>
      {shown !== null ? (shown === '' ? 'ไม่พบเลขบัตร' : shown) : masked}{' '}
      {shown !== null ? (
        <button type="button" className="linklike" onClick={() => setShown(null)} aria-label="ซ่อนเลขบัตร">
          ซ่อน
        </button>
      ) : (
        <button type="button" className="linklike" disabled={reveal.isPending} onClick={() => reveal.mutate()} aria-label="ดูเลขบัตรเต็ม">
          {reveal.isPending ? 'กำลังเปิด…' : 'ดู'}
        </button>
      )}
      {reveal.isError && <span className="muted"> เปิดไม่สำเร็จ ลองใหม่</span>}
    </span>
  )
}

function AuditCodesBadge({
  level,
  codes,
  onOpenCase,
}: {
  level: 'block' | 'warn'
  codes: string[]
  onOpenCase: () => void
}) {
  const [pinned, setPinned] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const prefix = level === 'block' ? 'ห้ามส่ง' : 'ควรตรวจ'
  const visible = pinned || hovered

  const updatePos = () => {
    const el = btnRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const popW = Math.min(320, window.innerWidth - 24)
    const left = Math.max(12, Math.min(r.right - popW, window.innerWidth - popW - 12))
    const spaceBelow = window.innerHeight - r.bottom
    const top = spaceBelow > 180 ? r.bottom + 6 : Math.max(12, r.top - 180)
    setPos({ top, left })
  }

  useEffect(() => {
    if (!visible) return
    updatePos()
    const onScroll = () => updatePos()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onScroll)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onScroll)
    }
  }, [visible])

  useEffect(() => {
    if (!pinned) return
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node
      if (!btnRef.current?.contains(target) && !popRef.current?.contains(target)) setPinned(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinned(false)
        setHovered(false)
      }
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [pinned])

  return (
    <span
      className="audit-tip"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        ref={btnRef}
        type="button"
        className={`badge ${level === 'block' ? 'badge--danger' : 'badge--warn'} audit-tip__btn`}
        title={formatAuditTooltip(prefix, codes)}
        aria-expanded={visible}
        onClick={() => setPinned((v) => !v)}
      >
        {prefix}: {codes.join(', ')}
      </button>
      {visible && pos && (
        <div
          ref={popRef}
          className="audit-tip__pop"
          role="tooltip"
          style={{ top: pos.top, left: pos.left }}
        >
          <strong className="audit-tip__head">
            {level === 'block' ? 'ห้ามส่ง (ติด C แน่นอน)' : 'ควรตรวจก่อนส่ง (เสี่ยงติด C/DENY)'}
          </strong>
          <ul className="audit-tip__list">
            {codes.map((code) => {
              const info = AUDIT_RULE_HINT[code]
              return (
                <li key={code}>
                  <span className="mono"><strong>{code}</strong></span>{' '}
                  {info ? info.name : 'ไม่ผ่านกฎตรวจก่อนส่ง'}
                  {info?.cCodes && <span className="audit-tip__ccode"> ({info.cCodes})</span>}
                  {info?.fix && <span className="audit-tip__fix">{info.fix}</span>}
                </li>
              )
            })}
          </ul>
          <button
            type="button"
            className="linklike audit-tip__more"
            onClick={() => {
              setPinned(false)
              setHovered(false)
              onOpenCase()
            }}
          >
            ดูรายละเอียดเคสทั้งหมด →
          </button>
        </div>
      )}
    </span>
  )
}

function CaseTableRow({ c, onOpen }: { c: CaseRow; onOpen: () => void }) {
  return (
    <tr className="row-click">
      <td data-label="ผู้ป่วย">
        <button type="button" className="linklike" onClick={onOpen} aria-label={`ดูรายละเอียดเคส VN ${c.vn}`}>
          <strong>{c.patient_name || <span className="muted">(ไม่พบชื่อ)</span>}</strong>
        </button>
        <br />
        <CidCell id={c.id} masked={c.patient_cid_masked} />
      </td>
      <td data-label="HN / VN" className="mono">
        {c.hn}
        <br />
        <span className="muted">{c.vn}{c.pdx ? ` · ${c.pdx}` : ''}</span>
        {c.dx_other && (
          <>
            <br />
            <span className="muted">รอง: {c.dx_other}</span>
          </>
        )}
      </td>
      <td data-label="วันที่รับบริการ">
        {formatDate(c.service_dt)}
        <span className="only-narrow"> · {formatTime(c.service_dt)}</span>
      </td>
      <td data-label="เวลา" className="hide-narrow">{formatTime(c.service_dt)}</td>
      <td data-label="สิทธิการรักษา">
        <strong>{fundGroupLabel(c.scheme_main, c.scheme_name)}</strong>
        <br />
        <span className="muted">
          {c.scheme_main || '—'} · สิทธิ {c.pttype}
          {c.rep_fund ? ` · REP: ${c.rep_fund}` : ''}
        </span>
      </td>
      <td data-label="กองทุนที่ส่งเบิกได้">
        <FundSuggestions funds={c.funds} />
      </td>
      <td data-label="ค่าใช้จ่ายรวม" className="num cell-money">{formatBaht(c.income_total)}</td>
      <td data-label="เบิกกับสิทธิ" className="num cell-money">{formatBaht(c.pay_fund)}</td>
      <td data-label="จ่ายเอง" className="num cell-money">
        {formatBaht(selfPay(c))}
        {c.pay_self_claimable > 0 && (
          <>
            <br />
            <span className="muted">เบิกได้ {formatBaht(c.pay_self_claimable)}</span>
          </>
        )}
      </td>
      <td data-label="สถานะ">
        <span className={`badge ${STATUS[c.status].badge}`}>{STATUS[c.status].label}</span>
        {c.audit_codes && c.audit_codes.length > 0 && (
          <>
            <br />
            <AuditCodesBadge level="block" codes={c.audit_codes} onOpenCase={onOpen} />
          </>
        )}
        {c.audit_warn && c.audit_warn.length > 0 && (
          <>
            <br />
            <AuditCodesBadge level="warn" codes={c.audit_warn} onOpenCase={onOpen} />
          </>
        )}
        {c.changed_after_submit && (
          <>
            <br />
            <span className="badge badge--warn" title="ส่งเบิกไปแล้ว แต่ข้อมูลใน HOSxP ถูกแก้ภายหลัง — เปิดดูรายละเอียดแล้วกดรับทราบ">
              แก้หลังส่งเบิก
            </span>
          </>
        )}
        {c.reconcile && c.reconcile.rep_count > 1 && (
          <> <span className="badge badge--dispatcher">{c.reconcile.rep_count} ใบ REP</span></>
        )}
        {c.reconcile && c.reconcile.status === 'missed_fund' && (
          <>
            <br />
            <span className="badge badge--admin">{c.reconcile.label}</span>
          </>
        )}
        {c.reconcile && c.reconcile.underclaimed && (
          <>
            <br />
            <span className="badge badge--admin">เบิกต่ำกว่าสิทธิ</span>
          </>
        )}
        {c.error_code && c.error_code !== '-' && (
          <>
            <br />
            <strong>{c.error_code}</strong>
            {c.error_desc && <span className="muted"> {c.error_desc}</span>}
          </>
        )}
        {c.rep_paid !== null && (
          <>
            <br />
            <span className="muted">ชดเชย {formatBaht(c.reconcile ? c.reconcile.rep_paid_total : c.rep_paid)}</span>
          </>
        )}
      </td>
    </tr>
  )
}

export function CaseModal({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ['case', id], queryFn: () => api.get<CaseDetail>('case', { t: id }) })
  const qc = useQueryClient()
  // ข้อมูล visit จาก HOSxP: ไม่โหลดจนกว่าจะกดดู (อ่านสดทุกครั้ง + บันทึกว่าใครดู) · ปุ่มสองส่วนใช้ข้อมูลชุดเดียวกัน
  const [showVisit, setShowVisit] = useState(false)
  const [showRights, setShowRights] = useState(false)
  const visit = useQuery({
    queryKey: ['case-visit', id],
    enabled: showVisit || showRights,
    staleTime: 0,
    gcTime: 0,
    queryFn: () => api.get<VisitDetail>('case_visit', { t: id }),
  })
  const [ackNote, setAckNote] = useState('')
  const ack = useMutation({
    mutationFn: () => api.post<{ acked: number }>('case_change_ack', { id, note: ackNote.trim() || undefined }),
    onSuccess: () => {
      setAckNote('')
      void qc.invalidateQueries({ queryKey: ['case', id] })
      void qc.invalidateQueries({ queryKey: ['cases'] })
      void qc.invalidateQueries({ queryKey: ['case-changes'] })
    },
  })
  const c = q.data?.case
  const r = q.data?.result
  const results = q.data?.results && q.data.results.length > 0 ? q.data.results : r ? [r] : []
  // ผลปัจจุบัน (นับในยอด) กับผลเดิมที่แก้แล้วส่งใหม่ (ประวัติ) — back-end เก่าไม่มี current = ถือเป็นผลปัจจุบันทั้งหมด
  const currentResults = results.filter((x) => x.current !== false)
  const oldResults = results.filter((x) => x.current === false)
  const rec = q.data?.reconcile
  return (
    <Modal
      title={c ? `เคส VN ${c.vn}` : 'รายละเอียดเคส'}
      onClose={onClose}
      wide
      footer={<button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>ปิด</button>}
    >
      {q.isError && <p className="alert alert--error" role="alert">{q.error instanceof ApiError ? q.error.message : 'โหลดไม่สำเร็จ'}</p>}
      {c && (
        <>
          <dl className="kv">
            <dt>ผู้ป่วย</dt>
            <dd>
              {c.patient_name || '—'} · <CidCell id={c.id} masked={c.patient_cid_masked} inline />
            </dd>
            <dt>HN</dt>
            <dd>{c.hn}</dd>
            <dt>รับบริการ</dt>
            <dd>{formatDate(c.service_dt)} เวลา {formatTime(c.service_dt)}</dd>
            <dt>สิทธิการรักษา</dt>
            <dd>{fundGroupLabel(c.scheme_main, c.scheme_name)} ({c.scheme_main || '—'}{c.scheme_sub ? ` / ${c.scheme_sub}` : ''}) · สิทธิ HOSxP {c.pttype}</dd>
            <dt>รหัสโรคหลัก</dt>
            <dd>{c.pdx || '—'}{c.dx_other ? ` (โรครอง: ${c.dx_other})` : ''}</dd>
            <dt>ค่าใช้จ่ายรวม</dt>
            <dd>{formatBaht(c.income_total)} บาท</dd>
            <dt>เบิกกับสิทธิ</dt>
            <dd>{formatBaht(c.pay_fund)} บาท</dd>
            <dt>จ่ายเอง</dt>
            <dd>{formatBaht(selfPay(c))} บาท (เบิกได้ {formatBaht(c.pay_self_claimable)} · เบิกไม่ได้ {formatBaht(c.pay_self_other)})</dd>
            <dt>รหัสปิดสิทธิ</dt>
            <dd>{c.auth_code || c.claim_code || '—'}</dd>
            <dt>สถานะ</dt>
            <dd><span className={`badge ${STATUS[c.status].badge}`}>{STATUS[c.status].label}</span></dd>
          </dl>

          {c.changes && c.changes.length > 0 && (
            <>
              <h3>ข้อมูลเปลี่ยนหลังส่งเบิก</h3>
              <p className="muted" style={{ marginTop: 0 }}>
                เคสนี้มีผล REP แล้ว แต่ภายหลังข้อมูลใน HOSxP ถูกแก้ — ตรวจว่าที่ส่งไปแล้วยังตรงกับข้อมูลใหม่ไหม (ต้องแก้ส่งใหม่/อุทธรณ์หรือไม่) แล้วกดรับทราบ
                · วันที่ในตารางคือวันที่ระบบ<strong>ตรวจพบ</strong>ตอนดึงจาก HOSxP
              </p>
              <ul className="fund-detail">
                {c.changes.map((ch) => (
                  <li key={ch.id}>
                    <span className={`badge ${ch.ack_at ? 'badge--neutral' : 'badge--warn'}`}>{ch.ack_at ? 'รับทราบแล้ว' : 'รอตรวจ'}</span>{' '}
                    <strong>{formatDateTime(ch.changed_at)}</strong>: {ch.fields.map((f) => CHANGE_FIELD_LABEL[f] ?? f).join(', ') || '—'}
                    <br />
                    <span className="muted">
                      ค่าใช้จ่ายรวม {formatBaht(ch.income_old)} → {formatBaht(ch.income_new)} บาท · เบิกกับสิทธิ {formatBaht(ch.pay_fund_old)} → {formatBaht(ch.pay_fund_new)} บาท
                      {ch.ack_at ? ` · ${ch.ack_by} รับทราบ ${formatDateTime(ch.ack_at)}${ch.ack_note ? ` (${ch.ack_note})` : ''}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
              {c.changes.some((ch) => !ch.ack_at) && (
                <div className="toolbar toolbar--range" style={{ marginTop: 8 }}>
                  <div className="field__control" style={{ flex: '1 1 260px' }}>
                    <label htmlFor="ack-note" className="sr-only">หมายเหตุการรับทราบ</label>
                    <input id="ack-note" className="field__input" maxLength={200} placeholder="หมายเหตุ เช่น ตรวจแล้ว ไม่กระทบยอด (ถ้ามี)" value={ackNote} onChange={(e) => setAckNote(e.target.value)} />
                  </div>
                  <button type="button" className="btn btn--primary btn--auto btn--small" disabled={ack.isPending} onClick={() => ack.mutate()}>
                    {ack.isPending ? 'กำลังบันทึก…' : 'รับทราบ ตรวจแล้ว'}
                  </button>
                </div>
              )}
              {ack.isError && <p className="alert alert--error" role="alert">{ack.error instanceof ApiError ? ack.error.message : 'บันทึกไม่สำเร็จ'}</p>}
            </>
          )}

          <h3>ตรวจก่อนส่ง</h3>
          {c.audit && c.audit.length > 0 ? (
            <ul className="fund-detail">
              {[...c.audit].sort((a, b) => Number(a.level === 'warn') - Number(b.level === 'warn')).map((f) => (
                <li key={f.code}>
                  <span className={`badge ${levelBadge(f.level)}`}>
                    {f.code} {LEVEL_LABEL[f.level ?? 'block']}
                  </span>{' '}
                  <strong>{f.name}</strong>
                  {f.c_codes && f.c_codes.length > 0 && <span className="muted"> (เสี่ยงติด C {f.c_codes.join(', ')})</span>}
                  <br />
                  <span className="muted">{f.reason}</span>
                  {f.fix && (
                    <>
                      <br />
                      วิธีแก้: {f.fix}
                    </>
                  )}
                </li>
              ))}
            </ul>
          ) : c.audit ? (
            <p>
              <span className="badge badge--success">ผ่าน</span> ไม่ติดกฎตรวจก่อนส่ง{c.audit_cid_checked === false ? ' (ยังไม่ได้ตรวจเลขบัตร เพราะถอดเลขบัตรไม่ได้)' : ''}
            </p>
          ) : null}

          <h3>กองทุนที่ส่งเบิกได้ (วิเคราะห์เบื้องต้น)</h3>
          {c.funds.length === 0 ? (
            <p className="muted">ไม่พบเงื่อนไขกองทุนเฉพาะจากข้อมูลที่ดึงมา</p>
          ) : (
            <ul className="fund-detail">
              {c.funds.map((f) => (
                <li key={f.code}>
                  <span className={`badge ${SUGGEST[f.status].badge}`}>{SUGGEST[f.status].label}</span> <strong>{f.name}</strong>
                  <br />
                  <span className="muted">{f.reason}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            วิเคราะห์จากสิทธิ หน่วยบริการประจำ รหัสโรคหลัก อายุ/เพศ Authen Code และรายการพิเศษของ รพ. ตามเงื่อนไขในเอกสารโครงการ — ยังไม่เห็นรายการยา/หัตถการรายตัวและประวัติรับบริการย้อนหลัง จึงเป็นตัวช่วยคัดกรอง ไม่ใช่ผลตัดสินของ สปสช.
          </p>

          <h3>ค่าใช้จ่ายรายหมวด</h3>
          <div className="table-wrap">
            <table className="data-table data-table--stack">
              <caption className="sr-only">ค่าใช้จ่ายรายหมวดของเคส</caption>
              <thead>
                <tr>
                  <th scope="col">หมวด</th>
                  <th scope="col" className="num">รายการ</th>
                  <th scope="col" className="num">บาท</th>
                </tr>
              </thead>
              <tbody>
                {q.data?.charges.map((x) => (
                  <tr key={x.income}>
                    <td>{x.name || `หมวด ${x.income}`}</td>
                    <td data-label="รายการ" className="num">{x.items}</td>
                    <td data-label="บาท" className="num">{formatBaht(x.amount)}</td>
                  </tr>
                ))}
                {q.data?.charges.length === 0 && (
                  <tr><td colSpan={3} className="muted">ไม่มีรายการค่าใช้จ่าย</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <h3>ประวัติ visit และรายการยา/หัตถการ</h3>
          {!showVisit ? (
            <p>
              <button type="button" className="btn btn--secondary btn--auto btn--small" onClick={() => setShowVisit(true)}>
                ดูประวัติ visit และรายการยา/หัตถการ
              </button>{' '}
              <span className="muted">อ่านสดจาก HOSxP ตอนกด และบันทึกว่าใครดู</span>
            </p>
          ) : (
            <>
              {visit.isLoading && <p className="muted" role="status">กำลังอ่านจาก HOSxP…</p>}
              {visit.isError && <p className="alert alert--error" role="alert">{visit.error instanceof ApiError ? visit.error.message : 'อ่านข้อมูล visit ไม่สำเร็จ'}</p>}
              {visit.data && (
                <>
                  {visit.data.warnings.length > 0 && <p className="alert alert--warn" role="status">{visit.data.warnings.join(' · ')}</p>}
                  <h4>การวินิจฉัย</h4>
                  {visit.data.dx.length === 0 ? (
                    <p className="muted">ไม่พบรหัสโรคของ visit นี้</p>
                  ) : (
                    <ul className="fund-detail">
                      {visit.data.dx.map((d) => (
                        <li key={d.code}>
                          <strong className="mono">{d.code}</strong> {d.name || <span className="muted">(ไม่มีชื่อโรคในระบบ)</span>}
                          {d.primary && <> <span className="badge badge--dispatcher">โรคหลัก</span></>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <h4>รายการยา/หัตถการ/ค่าบริการ ({visit.data.items_count.toLocaleString('th-TH')} รายการ)</h4>
                  {visit.data.items.length === 0 ? (
                    <p className="muted">ไม่พบรายการค่าใช้จ่ายของ visit นี้</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="data-table data-table--stack">
                        <caption className="sr-only">รายการยา หัตถการ และค่าบริการของ visit</caption>
                        <thead>
                          <tr>
                            <th scope="col">รายการ</th>
                            <th scope="col">หมวด</th>
                            <th scope="col" className="num">จำนวน</th>
                            <th scope="col" className="num">ราคา/หน่วย</th>
                            <th scope="col" className="num">ยอด (บาท)</th>
                            <th scope="col">การชำระ</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visit.data.items.map((x, i) => (
                            <tr key={`${x.icode}-${i}`}>
                              <th scope="row">
                                {x.name || <span className="muted">(ไม่พบชื่อ)</span>}
                                <br />
                                <span className="muted mono">{x.icode}</span>
                              </th>
                              <td data-label="หมวด" className="muted">{x.income_name || x.income}</td>
                              <td data-label="จำนวน" className="num">{x.qty.toLocaleString('th-TH')}</td>
                              <td data-label="ราคา/หน่วย" className="num">{formatBaht(x.unit_price)}</td>
                              <td data-label="ยอด (บาท)" className="num">{formatBaht(x.amount)}</td>
                              <td data-label="การชำระ">{PAIDST[x.paidst] ?? (x.paidst || '—')}</td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr>
                            <th scope="row" colSpan={4}>รวมทุกรายการ</th>
                            <td className="num">{formatBaht(visit.data.items_total)}</td>
                            <td />
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                  {visit.data.items_truncated && <p className="muted">แสดง 500 รายการแรกจาก {visit.data.items_count.toLocaleString('th-TH')} (ยอดรวมนับครบทุกรายการ)</p>}
                  {Math.abs(visit.data.items_total - c.income_total) >= 1 && (
                    <p className="alert alert--warn" role="status">
                      ยอดรวมใน HOSxP ตอนนี้ {formatBaht(visit.data.items_total)} บาท ไม่ตรงกับค่าใช้จ่ายรวมที่ระบบดึงมาเก็บ ({formatBaht(c.income_total)} บาท) — ข้อมูลใน HOSxP น่าจะถูกแก้หลังดึง ให้ดึงช่วงวันนั้นใหม่
                    </p>
                  )}
                </>
              )}
              <p>
                <button type="button" className="btn btn--secondary btn--auto btn--small" onClick={() => setShowVisit(false)}>
                  ซ่อนประวัติ visit
                </button>
              </p>
            </>
          )}

          <h3>สิทธิการรักษาและ Authen ของ visit นี้</h3>
          {!showRights ? (
            <p>
              <button type="button" className="btn btn--secondary btn--auto btn--small" onClick={() => setShowRights(true)}>
                ดูสิทธิและ Authen
              </button>{' '}
              <span className="muted">อ่านสดจาก HOSxP ตอนกด และบันทึกว่าใครดู</span>
            </p>
          ) : (
            <>
              {visit.isLoading && <p className="muted" role="status">กำลังอ่านจาก HOSxP…</p>}
              {visit.isError && <p className="alert alert--error" role="alert">{visit.error instanceof ApiError ? visit.error.message : 'อ่านข้อมูล visit ไม่สำเร็จ'}</p>}
              {visit.data && (visit.data.rights.length === 0 ? (
                <p className="muted">ไม่พบสิทธิที่ลงทะเบียนใน visit นี้</p>
              ) : (
                <div className="table-wrap">
                  <table className="data-table data-table--stack">
                    <caption className="sr-only">สิทธิการรักษาที่ลงทะเบียนใน visit</caption>
                    <thead>
                      <tr>
                        <th scope="col">สิทธิ</th>
                        <th scope="col">หน่วยบริการหลัก</th>
                        <th scope="col">หน่วยบริการรอง</th>
                        <th scope="col">Authen / Claim code</th>
                        <th scope="col">UCAE / โครงการ</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visit.data.rights.map((r) => (
                        <tr key={r.pttype}>
                          <th scope="row">
                            {r.pttype_name || '—'} <span className="muted mono">({r.pttype})</span>
                            {r.used && <> <span className="badge badge--success">ใช้ใน visit นี้</span></>}
                          </th>
                          <td data-label="หน่วยบริการหลัก">{r.hospmain ? `${r.hospmain_name || ''} (${r.hospmain})` : '—'}</td>
                          <td data-label="หน่วยบริการรอง">{r.hospsub ? `${r.hospsub_name || ''} (${r.hospsub})` : '—'}</td>
                          <td data-label="Authen / Claim code" className="mono">{r.auth_code || '—'}{r.claim_code ? ` / ${r.claim_code}` : ''}</td>
                          <td data-label="UCAE / โครงการ" className="mono">{r.ucae_code || '—'}{r.project_code ? ` / ${r.project_code}` : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
              <p>
                <button type="button" className="btn btn--secondary btn--auto btn--small" onClick={() => setShowRights(false)}>
                  ซ่อนสิทธิ
                </button>
              </p>
            </>
          )}

          <h3>เทียบกองทุนและยอดเงิน (HOSxP vs REP)</h3>
          {rec ? (
            <div className={`reconcile-box reconcile-box--${rec.status}`}>
              <div className="reconcile-box__head">
                <strong>ผลการตรวจเทียบ: {rec.label}</strong>
                <span className="muted">
                  {rec.rep_count > 0 ? `จับคู่แล้ว ${rec.rep_count} ใบ REP` : 'ยังไม่มีผล REP'}
                  {c.match_method ? ` · ${MATCH_METHOD[c.match_method] ?? c.match_method}` : ''}
                </span>
              </div>
              <div className="reconcile-grid">
                <div>
                  <span className="muted">ลูกหนี้สิทธิ (HOSxP)</span>
                  <strong>{formatBaht(c.pay_fund)} ฿</strong>
                </div>
                <div>
                  <span className="muted">ยอดส่งเบิก (REP รวม)</span>
                  <strong>{rec.rep_count > 0 ? `${formatBaht(rec.rep_claim_total)} ฿` : '—'}</strong>
                </div>
                <div>
                  <span className="muted">ยอดชดเชยจริง (REP รวม)</span>
                  <strong>{rec.rep_count > 0 ? `${formatBaht(rec.rep_paid_total)} ฿` : '—'}</strong>
                </div>
                <div>
                  <span className="muted">ส่วนต่างส่งเบิก vs สิทธิ</span>
                  <strong>
                    {rec.claim_diff !== null
                      ? `${rec.claim_diff > 0 ? '+' : ''}${formatBaht(rec.claim_diff)} ฿`
                      : '—'}
                  </strong>
                </div>
              </div>
              {rec.missed_funds.length > 0 && (
                <div className="reconcile-box__warn">
                  <strong>กองทุนที่คาดว่าเบิกได้แต่ยังไม่พบในผล REP:</strong>
                  <ul>
                    {rec.missed_funds.map((mf) => (
                      <li key={mf.code}>{mf.name} ({mf.code})</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : null}

          <h3>ผล REP{currentResults.length > 1 ? ` (${currentResults.length} รายการ)` : ''}</h3>
          {currentResults.length > 0 ? (
            <div className="stack">
              {currentResults.map((item) => (
                <div key={item.id} className="rep-item-card">
                  <dl className="kv">
                    <dt>REP No / TRAN_ID</dt>
                    <dd>
                      {item.rep_no} / {item.tran_id}{' '}
                      <span className={`badge ${STATUS[item.status].badge}`}>{STATUS[item.status].label}</span>
                      {oldResults.some((o) => o.superseded_by === item.id) && <span className="badge badge--neutral">ส่งใหม่</span>}
                      {item.rep_date && <span className="muted"> · ส่ง {formatDate(item.rep_date)}</span>}
                    </dd>
                    {currentResults.length === 1 && (
                      <>
                        <dt>จับคู่ด้วย</dt>
                        <dd>{MATCH_METHOD[c.match_method] ?? (c.match_method || '—')}</dd>
                      </>
                    )}
                    <dt>กองทุน</dt>
                    <dd>{item.fund_main || '—'}{item.fund_sub ? ` · ${item.fund_sub}` : ''}</dd>
                    <dt>เรียกเก็บ / ชดเชย</dt>
                    <dd>{formatBaht(item.claim_amount)} / {formatBaht(item.paid_amount)} บาท</dd>
                  </dl>
                  {item.error_desc && (
                    <div className="notice" style={{ marginTop: 10, marginBottom: 0 }}>
                      <strong>{item.error_code}: {item.error_desc}</strong>
                      {item.error_fix && <p style={{ margin: '6px 0 0' }}>วิธีแก้: {item.error_fix}</p>}
                    </div>
                  )}
                  {item.remark && <p style={{ margin: '8px 0 0' }}><strong>หมายเหตุ:</strong> {item.remark}</p>}
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">ยังไม่มีผล REP ที่จับคู่กับเคสนี้ — อัปโหลดไฟล์ REP ของช่วงนี้ที่เมนู "อัปโหลดไฟล์ REP"</p>
          )}
          {oldResults.length > 0 && (
            <section className="rep-history" aria-labelledby={`h-rep-history-${c.id}`}>
              <h4 id={`h-rep-history-${c.id}`}>ผลเดิมที่แก้แล้วส่งใหม่ ({oldResults.length})</h4>
              <p className="muted" style={{ marginTop: 0 }}>ไม่นับในยอดเรียกเก็บ/ชดเชยและสถานะเคส — เก็บไว้ดูว่าเคยติดอะไร</p>
              <ul className="rep-history__list">
                {oldResults.map((o) => (
                  <li key={o.id}>
                    <span>
                      REP {o.rep_no}
                      {o.rep_date ? <span className="muted"> · ส่ง {formatDate(o.rep_date)}</span> : null}
                    </span>
                    <span className={`badge ${STATUS[o.status].badge}`}>{STATUS[o.status].label}</span>
                    {o.error_code && o.error_code !== '-' && <strong>{o.error_code}</strong>}
                    {o.error_desc && <span className="muted">{o.error_desc}</span>}
                    {o.superseded_rep_no && (
                      <span>
                        → ส่งใหม่ได้ REP {o.superseded_rep_no}
                        {o.superseded_status ? ` (${STATUS[o.superseded_status].label})` : ''}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Modal>
  )
}
