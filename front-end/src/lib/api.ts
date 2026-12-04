/**
 * ตัวเรียก back-end (สัญญา: { success, data } หรือ { success:false, message, code? })
 *
 * - URL: `${API_BASE}/index.php?p=<action>&…`
 *   หน้าบ้านเรียกหลังบ้านผ่าน **reverse proxy ที่ path เดียวกันทั้ง dev และ production**: `/vc-insure/api`
 *   (dev = proxy ของ Vite · production = proxy ของเว็บเซิร์ฟเวอร์ ดู doc/DEPLOY-PROXY.md) → same-origin ไม่ต้องพึ่ง CORS
 *   และหน้าบ้านไม่ถือความลับ — header ลับ X-Internal-Proxy-Key แนบโดย proxy ฝั่งเซิร์ฟเวอร์
 *   ตั้ง VITE_API_BASE ตอน build เฉพาะกรณีต้องเรียก URL ตรงของหลังบ้านคนละโดเมน (ต้องตั้ง CORS_ALLOWED_ORIGINS ฝั่งหลังบ้าน)
 * - token เก็บใน localStorage (ห่อ try/catch เสมอ — โหมดส่วนตัว/บล็อกข้อมูลไซต์อาจ throw)
 * - 401 ที่เกี่ยวกับ token → แจ้ง handler ให้ล้าง session แล้วกลับหน้า login
 */

export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '/vc-insure/api'

const TOKEN_KEY = 'vcinsure.token'

/** code ที่ back-end ส่งมาเมื่อ token ใช้ไม่ได้ ต้องเด้งไปเข้าสู่ระบบใหม่ */
const SESSION_CODES = ['token_missing', 'token_expired', 'token_invalid', 'token_not_yet_valid', 'user_inactive']

export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* ใช้งานต่อได้ แค่ไม่จำ session ข้ามการรีโหลด */
  }
}

let onSessionExpired: ((message?: string) => void) | null = null
export function setSessionExpiredHandler(fn: ((message?: string) => void) | null): void {
  onSessionExpired = fn
}

interface RequestOptions {
  query?: Record<string, string | number | undefined>
  body?: unknown
  /** ส่งไฟล์เป็นไบต์ตรงๆ (ไม่ใช่ JSON/multipart) — ผ่าน proxy PHP ได้ */
  raw?: Blob
}

async function request<T>(method: 'GET' | 'POST', action: string, opts: RequestOptions = {}): Promise<T> {
  const params = new URLSearchParams({ p: action })
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined && v !== '') params.set(k, String(v))
  }

  const headers: Record<string, string> = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (opts.raw) headers['Content-Type'] = 'application/octet-stream'
  else if (opts.body !== undefined) headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetch(`${API_BASE}/index.php?${params.toString()}`, {
      method,
      headers,
      body: opts.raw ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    })
  } catch {
    throw new ApiError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบเครือข่ายแล้วลองใหม่', 0)
  }

  // เซิร์ฟเวอร์ต่ออายุช่วงว่างให้ทุก request ด้วย token ใบใหม่ — แทนที่ใบเดิม (ไม่ต่ออายุเกินเพดานรวม 8 ชม.)
  const refreshed = res.headers?.get?.('X-Refresh-Token')
  if (refreshed) setToken(refreshed)

  // ถ้าเซิร์ฟเวอร์ตอบไม่ใช่ JSON (เช่น หน้า error ของ proxy) ห้ามโชว์ข้อความดิบให้ผู้ใช้
  let json: { success?: boolean; data?: T; message?: string; code?: string } | null = null
  try {
    json = await res.json()
  } catch {
    json = null
  }

  if (!res.ok || !json || json.success === false) {
    const code = json?.code
    if (res.status === 401 && code && SESSION_CODES.includes(code)) {
      onSessionExpired?.(json?.message)
    }
    throw new ApiError(json?.message ?? 'เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง', res.status, code)
  }
  return json.data as T
}

export const api = {
  get: <T>(action: string, query?: RequestOptions['query']) => request<T>('GET', action, { query }),
  post: <T>(action: string, body: unknown = {}) => request<T>('POST', action, { body }),
  /** อัปโหลดไฟล์ดิบ: ชื่อไฟล์เดิมส่งใน query t */
  upload: <T>(action: string, file: File) => request<T>('POST', action, { query: { t: file.name }, raw: file }),
}

// ── ชนิดข้อมูลที่ back-end ส่งมา ────────────────────────────────

export type Role = 'viewer' | 'staff' | 'lead' | 'admin' | 'superadmin'

/** his = ตรวจรหัสผ่านกับ HOSxP · local = รหัสผ่านในระบบนี้ (บัญชีสำรอง) */
export type AuthSource = 'his' | 'local'

export interface SessionUser {
  username: string
  fullname: string
  role: Role
  auth_source: AuthSource
  /** จัดการผู้ใช้ได้ (เฉพาะผู้ที่ back-end กำหนด — ใช้ซ่อนเมนูเท่านั้น back-end ตรวจซ้ำ) */
  can_manage_users?: boolean
}

export interface LoginResult {
  token: string
  expires_in: number
  user: SessionUser
}

export type CodeKind = 'error' | 'deny'

export interface CodeRow {
  kind: CodeKind
  code: string
  description: string
  fix: string | null
  source: string
  updated_by: string
  updated_at: string
}

export interface CodesResult {
  items: CodeRow[]
  total: number
}

export type CodeSummary = Record<CodeKind, { total: number; edited: number }>

export interface UserRow {
  id: number
  username: string
  officer_id?: number | null
  fullname: string
  role: Role
  auth_source: AuthSource
  active: boolean
  last_login_at: string | null
  created_at: string
  locked: boolean
}

export interface AuditRow {
  id: number
  at: string
  actor: string
  action: string
  target: string
  detail: string | null
  ip: string
}

export interface HisUser {
  officer_id?: number | null
  username: string
  name: string
}

/** ผลค้นรายชื่อใน HOSxP (his_users) — added = มีชื่ออยู่ในระบบนี้แล้ว */
export interface HisUserHit extends HisUser {
  disabled: boolean
  added: boolean
  added_role: Role | null
  added_active: boolean | null
}

export type MapStatus = 'unmapped' | 'guess' | 'confirmed'

export interface PttypeRow {
  pttype: string
  his_name: string
  his_hipdata_code: string
  his_isuse: number | null
  visit_count_90d: number
  scheme_main: string
  scheme_sub: string
  track: boolean
  /** เลิกใช้จริง (ผู้ดูแลตั้งเอง หรือตาม HOSxP) — หลังบ้านรุ่นเก่าไม่ส่งมา */
  inactive?: boolean
  /** null = ตาม HOSxP · 1 = ผู้ดูแลระบุเลิกใช้ · 0 = ผู้ดูแลระบุยังใช้อยู่ */
  inactive_override?: number | null
  deadline_rule: string
  map_status: MapStatus
  last_seen_at: string | null
  mapped_by: string
  mapped_at: string | null
}

export interface PttypeMapResult {
  items: PttypeRow[]
  total: number
  counts: { unmapped: number; guess: number; confirmed: number; tracked: number; last_sync: string | null; hidden_inactive: number; inactive?: number }
}

export interface SchemeRow {
  scheme_main: string
  scheme_sub: string
  name: string
  payer: string
  deadline_rule_default: string
  updated_by: string
  updated_at: string
}

export interface UsageSummary {
  active_now: number
  active_users: number
  logins_today: number
  users_today: number
  users_7d: number
  users_30d: number
  failed_today: number
  requests_today: number
}

export interface UsageDay {
  date: string
  logins: number
  users: number
  requests: number
  failed: number
}

export interface UsageStats {
  days: number
  summary: UsageSummary
  daily: UsageDay[]
  hourly: { hour: number; requests: number }[]
  top_users: { username: string; fullname: string; logins: number; requests: number; last_seen: string | null; minutes: number }[]
  top_actions: { action: string; requests: number; users: number }[]
  session_rules: { idle_minutes: number; max_hours: number; retention_days: number }
}

export type SessionStatus = 'active' | 'logout' | 'idle' | 'max' | 'revoked'

export interface UsageSession {
  username: string
  fullname: string
  login_at: string
  last_seen_at: string
  ended_at: string | null
  end_reason: string
  ip: string
  user_agent: string
  request_count: number
  status: SessionStatus
}

// ── REP (ผลตอบกลับจาก สปสช.) ───────────────────────────────────

export type FundGroup = 'HC' | 'AE' | 'INST' | 'IP' | 'DMIS' | 'PP' | 'DRUG'
export type CaseStatus = 'passed' | 'partial' | 'denied' | 'error'

export interface RepCodeInfo {
  code: string
  count: number
  class?: string
  description: string
  fix: string
  known: boolean
}

export interface RepPreview {
  id: number
  filename: string
  meta: { hcode: string; case_type: string; send_date: string | null; filename_ok: boolean }
  counts: { total: number; passed: number; failed: number }
  class_counts: { none: number; c: number; deny: number; other: number }
  totals: { claim_all: number; claim_passed: number; paid: number }
  groups: Record<string, { claim: number; paid: number }>
  schemes: Record<string, number>
  summary: { rep_no: string; total: number; passed: number; failed: number; paid_total: number }[]
  checks: {
    reconciled: boolean
    per_rep: {
      rep_no: string
      count_ok: boolean
      paid_ok: boolean
      sheet: { total: number; passed: number; failed: number; paid: number } | null
      detail: { total: number; passed: number; failed: number; paid: number }
    }[]
  }
  error_codes: RepCodeInfo[]
  deny_codes: RepCodeInfo[]
  sample: { tran_id: string; hn: string; error_code: string; fund_main: string; claim_amount: number; paid_amount: number }[]
  items: number
  note_rows: number
  warnings: string[]
}

export interface RepFile {
  id: number
  filename: string
  hcode: string
  case_type: string
  send_date: string | null
  rep_no: string
  status: 'preview' | 'committed'
  case_count: number
  pass_count: number
  fail_count: number
  total_claim: number
  total_paid: number
  reconciled: boolean
  uploaded_by: string
  uploaded_at: string
  committed_at: string | null
}

export interface RepCaseRow {
  id: number
  rep_file_id: number
  rep_no: string
  tran_id: string
  seq_no: string
  hn: string
  an: string
  case_type: string
  service_dt: string | null
  error_code: string
  error_class: string
  status: CaseStatus
  fund_main: string
  scheme_main: string
  claim_amount: number
  paid_amount: number
  remark: string | null
  osr_deadline: string | null
  error_desc: string | null
  error_fix: string | null
  item_count: number
  /** จำนวนครั้งก่อนหน้าที่ส่ง TRAN_ID นี้แล้วถูกแทนที่ (0 = ส่งครั้งแรก) */
  prev_count?: number
  /** ผลเดิมที่แก้แล้วส่งใหม่: ผลของ REP ใหม่ที่มาแทน (ว่าง = ยังเป็นผลปัจจุบัน) */
  new_rep_no?: string | null
  new_status?: CaseStatus | null
  new_error_code?: string | null
}

/** ผล REP ทุกครั้งของ TRAN_ID เดียวกัน (แก้แล้วส่งใหม่/อุทธรณ์) ใหม่สุดก่อน */
export interface RepHistoryItem {
  id: number
  rep_no: string
  status: CaseStatus
  error_code: string
  claim_amount: number
  paid_amount: number
  rep_date: string | null
  current: boolean
}

export interface RepCaseDetail {
  case: RepCaseRow & { fund_sub: string; scheme_sub: string; late_pct: number; drg: string; rw: number; adjrw: number; audit_result: string | null; invoice_no: string; discharge_dt: string | null }
  items: {
    kind: 'DENY' | 'ZERO' | 'DRUG'
    fund: string
    claim_code: string
    tmt: string
    category: string
    qty_claim: string
    qty_paid: string
    amount_claim: string
    amount_paid: string
    deny_code: string
    reason: string | null
    deny_desc: string | null
    deny_fix: string | null
  }[]
  /** มีเมื่อ TRAN_ID นี้ถูกส่งมากกว่า 1 ครั้ง */
  history?: RepHistoryItem[]
}

export interface FundSummary {
  fy: number
  from: string
  to: string
  files: { id: number; filename: string; case_type: string; send_date: string | null; rep_no: string; case_count: number; pass_count: number; fail_count: number; total_claim: number; total_paid: number; reconciled: boolean }[]
  groups: Record<string, { claim: number; paid: number }>
  totals: { cases: number; passed: number; failed: number; paid: number; claim: number }
  by_status: Record<CaseStatus, number>
  by_scheme: { scheme: string; cases: number; failed: number; paid: number; claim: number }[]
  top_errors: { code: string; class: string; count: number; description: string; fix: string }[]
}


// ── รายการเคสจาก HOSxP (S2) ─────────────────────────────────────

export type CaseListStatus = 'pending' | CaseStatus

/** ผลวิเคราะห์เบื้องต้นว่าเคสนี้น่าจะส่งเบิกกองทุนไหนได้ (back-end: models/fund_rules.php)
 *  likely = เข้าเงื่อนไขตามข้อมูลที่มี · check = ต้องตรวจเพิ่ม · info = ข้อมูลประกอบ */
export interface FundSuggestion {
  code: string
  name: string
  status: 'likely' | 'check' | 'info'
  reason: string
  rep_group?: string
  channel?: string
}

export interface CaseReconcile {
  status: 'pending' | 'complete' | 'missed_fund' | 'underclaimed' | 'issue'
  label: string
  rep_count: number
  rep_funds: string[]
  rep_claim_total: number
  rep_paid_total: number
  claim_diff: number | null
  underclaimed: boolean
  missed_funds: { code: string; name: string; status: string }[]
  /** จำนวนผล REP เดิมที่แก้แล้วส่งใหม่ (ไม่นับในยอด) — มีเฉพาะหน้ารายละเอียดเคส */
  rep_history?: number
}

export interface CaseRepResult {
  id: number
  rep_no: string
  tran_id: string
  error_code: string
  error_class: string
  status: CaseStatus
  fund_main: string
  fund_sub: string
  claim_amount: number
  paid_amount: number
  remark: string | null
  osr_deadline: string | null
  error_desc: string | null
  error_fix: string | null
  /** วันส่งของไฟล์ REP */
  rep_date?: string | null
  /** false = ผลเดิมที่แก้แล้วส่งใหม่ (ถูกแทนที่ ไม่นับในยอด) */
  current?: boolean
  superseded_by?: number | null
  superseded_rep_no?: string | null
  superseded_status?: CaseStatus | null
}

export interface CaseRow {
  id: number
  vn: string
  hn: string
  service_dt: string
  pttype: string
  scheme_main: string
  scheme_sub: string
  /** ชื่อสิทธิ/กองทุนตามที่ตั้งในระบบ (insure_mas_scheme) */
  scheme_name: string | null
  dept: string
  pdx: string
  dx_other?: string
  sex: string
  age_y: number | null
  income_total: number
  uc_money: number
  paid_money: number
  /** เบิกกับกองทุน/ต้นสังกัด (HOSxP paidst 02 ลูกหนี้สิทธิ) */
  pay_fund: number
  /** กองทุนที่น่าจะส่งเบิกได้ (วิเคราะห์เบื้องต้นตามเงื่อนไขใน doc) */
  funds: FundSuggestion[]
  /** จ่ายเองแต่เบิกได้ (paidst 01) */
  pay_self_claimable: number
  /** จ่ายเองเบิกไม่ได้ (paidst 03) */
  pay_self_other: number
  /** ชื่อ-สกุล/เลขบัตร อ่านสดจาก HOSxP ตอนแสดงผล (ระบบนี้ไม่เก็บชื่อ-สกุล) — ว่างถ้าอ่านไม่ได้ */
  patient_name: string
  /** เลขบัตรแบบปิดบัง เช่น 3-XXXX-XXXXX-74-5 — เลขเต็มดูทีละรายผ่าน case_cid */
  patient_cid_masked: string
  auth_code: string
  status: CaseListStatus
  match_method: string
  last_sync_at: string | null
  result_id: number | null
  error_code: string | null
  error_class: string | null
  rep_claim: number | null
  rep_paid: number | null
  rep_fund: string | null
  rep_no: string | null
  error_desc: string | null
  reconcile?: CaseReconcile
  /** รหัสกฎตรวจก่อนส่งชุดห้ามส่ง (block) ที่ไม่ผ่าน เช่น ['PA03'] */
  audit_codes?: string[]
  /** รหัสกฎชุดควรตรวจ (warn) ที่ไม่ผ่าน เช่น ['PA11'] */
  audit_warn?: string[]
  /** ส่งเบิกไปแล้ว (มีผล REP) แต่ข้อมูลใน HOSxP ถูกแก้ภายหลัง และยังไม่มีคนรับทราบ */
  changed_after_submit?: boolean
}

/** การแก้ใน HOSxP หลังส่งเบิก (1 ครั้งที่ตรวจพบ) — fields = รหัสกลุ่มข้อมูลที่เปลี่ยน (ดู CHANGE_FIELD_LABEL) */
export interface CaseChange {
  id: number
  changed_at: string
  fields: string[]
  status_before: string
  income_old: number
  income_new: number
  pay_fund_old: number
  pay_fund_new: number
  ack_by: string
  ack_at: string | null
  ack_note: string
}

/** สรุปเคสที่แก้หลังส่งและยังไม่รับทราบ (?p=case_changes) */
export interface CaseChangesSummary {
  cases: number
  changes: number
  last_changed: string | null
  pay_fund_delta: number
}

export type AuditLevel = 'block' | 'warn'

/** ประวัติ visit ที่อ่านสดจาก HOSxP ตอนกดดู (?p=case_visit) — ไม่เก็บลงฐานของระบบ */
export interface VisitDetail {
  dx: { code: string; name: string; primary: boolean }[]
  items: { icode: string; name: string; qty: number; unit_price: number; amount: number; paidst: string; income: string; income_name: string }[]
  items_total: number
  items_count: number
  items_truncated: boolean
  rights: {
    pttype: string
    pttype_name: string
    /** สิทธิที่ใช้จริงของ visit นี้ */
    used: boolean
    hospmain: string
    hospmain_name: string
    hospsub: string
    hospsub_name: string
    auth_code: string
    claim_code: string
    ucae_code: string
    project_code: string
  }[]
  /** ส่วนที่อ่านไม่ได้ (เช่น ไม่มีตารางชื่อโรค) — ส่วนอื่นยังแสดงปกติ */
  warnings: string[]
}

/** ผลกฎตรวจก่อนส่งที่ไม่ผ่าน 1 ข้อ */
export interface AuditFailure {
  code: string
  name: string
  reason: string
  level?: AuditLevel
  fix?: string
  c_codes?: string[]
}

export interface PreAuditRow {
  id: number
  vn: string
  hn: string
  service_dt: string
  pttype: string
  scheme_main: string
  scheme_name: string | null
  pdx: string
  income_total: number
  pay_fund: number
  status: CaseListStatus
  error_code: string | null
  /** มีกฎห้ามส่งอย่างน้อย 1 ข้อ (false = มีแต่กฎควรตรวจ) */
  blocked?: boolean
  failures: AuditFailure[]
  patient_name?: string
  patient_cid_masked?: string
}

/** ตรวจก่อนส่ง (?p=pre_audit) */
export interface PreAudit {
  from: string
  to: string
  scope: 'pending' | 'all'
  rule: string
  level?: '' | AuditLevel
  items: PreAuditRow[]
  total: number
  /** blocked = เคสที่มีกฎห้ามส่ง · warned = เคสที่มีแต่กฎควรตรวจ (ไม่ซ้อนกัน) */
  summary: { checked: number; blocked: number; blocked_amount: number; warned?: number; warned_amount?: number; cid_unknown: number; cid_missing: number }
  rules: { code: string; level?: AuditLevel; name: string; c_codes: string[]; fix: string; cases: number; amount: number; rep_hits?: number }[]
  backtest: { rep_c: number; caught: number; caught_block?: number; uncaught_codes: { code: string; cases: number }[] }
  patients_ok?: boolean
}

/** สรุปรายเดือน/รายวัน (?p=monthly) — ยอดรวมเท่านั้น */
export interface MonthlyRow {
  visits: number
  patients: number
  days_with_data: number
  /** ค่าใช้จ่ายรวมทุกสถานะการชำระ */
  income: number
  /** ควรเบิก = เรียกเก็บกับสิทธิ (paidst 02) ตามข้อมูล รพ. */
  expected: number
  with_rep: number
  /** ส่วนของ expected ที่เคสยังไม่มีผล REP */
  unsent_amount: number
  /** ยอดที่ส่งเบิกตาม REP */
  rep_claim: number
  /** ยอดที่ สปสช. ชดเชยตาม REP */
  rep_paid: number
  /** จำนวนเคสตามสถานะ (ไม่มีถ้าเซิร์ฟเวอร์ยังเป็นรุ่นก่อน 3 ธ.ค. 69) */
  status?: Record<CaseListStatus, number>
}
export interface MonthlyMonth extends MonthlyRow {
  month: string
  days_in_month: number
  /** จำนวนวันของเดือนที่ผ่านมาแล้ว (เดือนในอนาคต = 0) */
  days_elapsed: number
}
export interface MonthlyDay extends MonthlyRow {
  date: string
  future: boolean
}
export interface MonthlySummary {
  fy_be: number
  from: string
  to: string
  today: string
  fy_options: number[]
  months: MonthlyMonth[]
  totals: Omit<MonthlyRow, 'days_with_data'>
  rep_unmatched: { rows: number; paid_amount: number }
  /** false = เซิร์ฟเวอร์อ่านผล REP ไม่ได้ (เช่น ยังไม่ได้รัน migration 006) ยอด REP จึงเป็น 0 */
  rep_linked?: boolean
  detail: { month: string; days: MonthlyDay[] } | null
}

/** สรุปเคสที่ยังไม่มีผล REP (?p=unsent) — ยอดรวมเท่านั้น */
export interface UnsentMoney {
  cases: number
  amount: number
}
export interface UnsentSummary {
  from: string
  to: string
  today: string
  /** horizon = วันรับบริการล่าสุดที่มีใน REP ที่บันทึกแล้ว (null = ยังไม่มี REP) */
  rep: { horizon: string | null; files: number; last_upload: string | null }
  totals: {
    cases: number
    with_rep: number
    without_rep: number
    unsent: number
    unsent_amount: number
    likely_missed: number
    likely_missed_amount: number
    zero_fund: number
  }
  aging: Record<'d15' | 'd30' | 'd60' | 'd90' | 'older', UnsentMoney>
  schemes: { scheme_main: string; name: string; cases: number; amount: number; likely_missed: number }[]
  deadlines: { deadline: string; fiscal_year_be: number; days_left: number; cases: number; amount: number; first_date: string; last_date: string }[]
  months: {
    month: string
    cases: number
    with_rep: number
    without_rep: number
    unsent: number
    unsent_amount: number
    likely_missed: number
    likely_missed_amount: number
  }[]
  coverage: { days: number; days_missing: number; gaps: { from: string; to: string }[]; gap_ranges: number }
}

export interface CaseList {
  items: CaseRow[]
  total: number
  from: string
  to: string
  summary: {
    all: number
    by_status: Record<CaseListStatus, number>
    income: number
    last_sync: string | null
    pay_fund: number
    pay_self_claimable: number
    pay_self_other: number
    overdue_15d?: number
    underclaimed?: number
    /** เคสที่แก้หลังส่งและยังไม่รับทราบ */
    changed_open?: number
  }
  /** กลุ่มสิทธิ (สิทธิหลัก) ที่ตั้ง "ติดตามเบิก" ไว้ — ใช้เป็นตัวเลือกกรอง */
  schemes: { scheme_main: string; name: string; cases: number }[]
  /** false = ต่อ HOSxP อ่านชื่อ-สกุลไม่ได้ในตอนนี้ */
  patients_ok: boolean
}

export interface CaseDetail {
  case: {
    id: number
    vn: string
    hn: string
    an: string
    sex: string
    age_y: number | null
    service_dt: string
    pttype: string
    scheme_main: string
    scheme_sub: string
    scheme_name: string | null
    hospmain: string
    hospsub: string
    dept: string
    spclty: string
    pdx: string
    dx_other?: string
    income_total: number
    uc_money: number
    paid_money: number
    pay_fund: number
    pay_self_claimable: number
    pay_self_other: number
    funds: FundSuggestion[]
    patient_name: string
    patient_cid_masked: string
    auth_code: string
    claim_code: string
    ucae_code: string
    project_code: string
    status: CaseListStatus
    match_method: string
    matched_at: string | null
    last_sync_at: string | null
    result_id: number | null
    /** ประวัติการแก้ใน HOSxP หลังส่งเบิก (ใหม่ → เก่า) */
    changes?: CaseChange[]
    /** ตรวจก่อนส่ง (BLOCK) ที่ไม่ผ่าน — ว่าง = ผ่านทุกข้อ */
    audit?: AuditFailure[]
    /** false = ถอดเลขบัตรไม่ได้ จึงไม่ได้ตรวจ PA01 */
    audit_cid_checked?: boolean
  }
  charges: { income: string; name: string; amount: number; items: number }[]
  result: CaseRepResult | null
  results?: CaseRepResult[]
  reconcile?: CaseReconcile
  patients_ok: boolean
}

export interface SyncResult {
  from: string
  to: string
  seen?: number
  new?: number
  changed?: number
  /** ในนั้นเป็นเคสที่ส่งเบิกไปแล้ว */
  changed_after_submit?: number
  missing?: number
  matched?: number
  cid_not_encrypted?: boolean
  /** true = ไม่ได้ดึงใหม่ (เพิ่งดึงไปแล้ว หรือมีคนอื่นกำลังดึงอยู่) */
  skipped?: boolean
  reason?: 'recent' | 'busy'
  last_sync?: string
}

/** เลขบัตรเต็มของเคสเดียว (ว่าง = ไม่พบในทะเบียนผู้ป่วย) */
export interface CaseCid {
  cid: string
  cid_formatted: string
}

// ── ตั้งค่ารายการพิเศษ (ADP) ─────────────────────────────────────

export interface AdpItem {
  id: number
  flag: string
  icode: string
  note: string
  active: boolean
  updated_by: string
  updated_at: string
  /** ชื่อรายการใน HOSxP (null = ไม่พบรหัสนี้ หรืออ่านไม่ได้) */
  his_name: string | null
}

export interface AdpList {
  items: AdpItem[]
  flags: { flag: string; label: string }[]
  /** false = อ่านชื่อรายการจาก HOSxP ไม่ได้ในขณะนี้ */
  his_ok: boolean
}

// ── ผล REP ที่ยังไม่ได้จับคู่ + สาเหตุ ─────────────────────────────

export interface MatchStatus {
  /** ตรวจกติกาจับคู่ด้วยเลขบัตร: warn = เลขบัตรของ REP กับ HOSxP ไม่ตรงกันเป็นส่วนใหญ่ (คีย์ CID_HASH_KEY อาจไม่ตรงกัน) หรือเคสไม่มีแฮชเลขบัตร */
  pid: { pairs: number; equal: number; differ: number; results_no_pid: number; cases_no_pid: number; cases_all: number; warn: boolean }
  results: number
  unmatched: number
  no_date: number
  /** วันที่รับบริการของผลที่ยังไม่จับคู่ · cases_pulled = จำนวนเคสของวันนั้นที่ดึงมาแล้ว (0 = ยังไม่ได้ดึงวันนั้น) */
  dates: { d: string; unmatched: number; cases_pulled: number }[]
  pulled_dates: number
  /** สิทธิของ visit ที่ผลค้างอยู่ (อ่านจาก HOSxP) */
  pttypes: { pttype: string; name: string; count: number; tracked: boolean; known: boolean }[]
  not_in_hosxp: number
  ipd: number
  hn_mismatch: number
  /** null = ไม่ได้ตรวจ · false = ต่อ HOSxP ไม่ได้ */
  his_ok: boolean | null
}

export interface SyncForRepResult {
  dates_done: number
  dates_left: number
  seen?: number
  new?: number
  matched?: number
  skipped?: boolean
}
