import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '@/App'
import { splitRange } from '@/pages/Cases'
import { setToken, type Role } from '@/lib/api'
import { AuthProvider } from '@/lib/auth'
import { MONTHS_FULL, addDays, formatThaiLong, todayYmd } from '@/lib/thaiDate'

const codeRows = [
  { kind: 'error', code: '217', description: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีคุมกำเนิด', fix: 'ตรวจรหัสโรค', source: 'C ERROR 2565', updated_by: '', updated_at: '' },
  { kind: 'deny', code: 'D566', description: 'ยังไม่ทราบความหมาย', fix: null, source: 'แก้โดยผู้ใช้ในระบบ', updated_by: 'tlead', updated_at: '2026-11-18 22:12:16' },
]

/** จำลอง back-end ตาม action (?p=) ที่หน้าเรียก คืนรายการ action ที่ถูกเรียกไว้ให้ตรวจ */
const userRows = [
  { id: 1, username: 'sanc', fullname: 'ซันซ์', role: 'superadmin', auth_source: 'his', active: true, last_login_at: null, created_at: '', locked: false },
  { id: 2, username: 'claim1', fullname: 'เคลม', role: 'admin', auth_source: 'his', active: true, last_login_at: null, created_at: '', locked: false },
  { id: 3, username: 'nurse1', fullname: 'พยาบาล', role: 'staff', auth_source: 'his', active: true, last_login_at: null, created_at: '', locked: true },
]
const pttypeRows = [
  { pttype: '01', his_name: 'UC บัตรทอง', his_hipdata_code: 'UCS', his_isuse: 1, visit_count_90d: 50, scheme_main: 'UCS', scheme_sub: '', track: true, deadline_rule: '', map_status: 'guess', last_seen_at: '2026-11-19 10:00:00', mapped_by: '', mapped_at: null },
  { pttype: '09', his_name: 'ชำระเงินเอง', his_hipdata_code: '', his_isuse: 1, visit_count_90d: 0, scheme_main: '', scheme_sub: '', track: false, deadline_rule: '', map_status: 'unmapped', last_seen_at: '2026-11-19 10:00:00', mapped_by: '', mapped_at: null },
]
const schemeRows = [
  { scheme_main: 'UCS', scheme_sub: '', name: 'หลักประกันสุขภาพแห่งชาติ', payer: 'สปสช.', deadline_rule_default: '', updated_by: '', updated_at: '' },
  { scheme_main: 'SSS', scheme_sub: '', name: 'ประกันสังคม', payer: 'สปส.', deadline_rule_default: '', updated_by: '', updated_at: '' },
]

const repPreview = {
  id: 7,
  filename: 'eclaim_10741_OP_25690929_150520540.xls',
  meta: { hcode: '10741', case_type: 'OP', send_date: '2026-09-29', filename_ok: true },
  counts: { total: 407, passed: 402, failed: 5 },
  class_counts: { none: 402, c: 2, deny: 3, other: 0 },
  totals: { claim_all: 634076.25, claim_passed: 610844.25, paid: 308045.82 },
  groups: { HC: { claim: 253211, paid: 121953 }, AE: { claim: 46065, paid: 41340 }, INST: { claim: 0, paid: 0 }, PP: { claim: 1000, paid: 1000 }, DRUG: { claim: 308458.25, paid: 143752.82 } },
  schemes: { UCS: 185, WEL: 222 },
  summary: [{ rep_no: '690900679', total: 407, passed: 402, failed: 5, paid_total: 308045.82 }],
  checks: { reconciled: true, per_rep: [{ rep_no: '690900679', count_ok: true, paid_ok: true, sheet: { total: 407, passed: 402, failed: 5, paid: 308045.82 }, detail: { total: 407, passed: 402, failed: 5, paid: 308045.82 } }] },
  error_codes: [{ code: '217', count: 1, class: 'c', description: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด', fix: 'ตรวจสอบการให้รหัสโรค', known: true }, { code: 'DENY', count: 3, class: 'deny', description: '', fix: '', known: true }],
  deny_codes: [{ code: 'D566', count: 2, description: '', fix: '', known: false }],
  sample: [],
  items: 933,
  note_rows: 30,
  warnings: ['รหัส DENY D566 ยังไม่มีความหมายในตาราง — เติมได้ที่หน้า "ค้นรหัส C / DENY"'],
}
const fundSummary = {
  fy: 2569,
  from: '2025-10-01',
  to: '2026-09-30',
  files: [{ id: 1, filename: 'eclaim_10741_OP_25690929_150520540.xls', case_type: 'OP', send_date: '2026-09-29', rep_no: '690900679', case_count: 407, pass_count: 402, fail_count: 5, total_claim: 634076.25, total_paid: 312348.57, reconciled: true }],
  groups: { HC: { claim: 253211, paid: 121953 }, AE: { claim: 46065, paid: 41340 }, INST: { claim: 0, paid: 0 }, IP: { claim: 0, paid: 0 }, DMIS: { claim: 0, paid: 0 }, PP: { claim: 1000, paid: 1000 }, DRUG: { claim: 308458.25, paid: 143752.82 } },
  totals: { cases: 407, passed: 402, failed: 5, paid: 312348.57, claim: 634076.25 },
  by_status: { passed: 283, partial: 119, denied: 3, error: 2 },
  by_scheme: [{ scheme: 'WEL', cases: 222, failed: 3, paid: 150000, claim: 300000 }, { scheme: 'UCS', cases: 185, failed: 2, paid: 162348.57, claim: 334076.25 }],
  top_errors: [{ code: '217', class: 'c', count: 1, description: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด', fix: 'ตรวจสอบการให้รหัสโรค' }],
}

const matchStatusPending = {
  pid: { pairs: 0, equal: 0, differ: 0, results_no_pid: 0, cases_no_pid: 0, cases_all: 0, warn: false },
  results: 407,
  unmatched: 407,
  no_date: 0,
  dates: [
    { d: '2026-08-03', unmatched: 1, cases_pulled: 0 },
    { d: '2026-08-19', unmatched: 182, cases_pulled: 0 },
    { d: '2026-08-20', unmatched: 224, cases_pulled: 0 },
  ],
  pulled_dates: 0,
  pttypes: [{ pttype: 'C9', name: 'C9 กรณีอุบัติเหตุฉุกเฉินนอกเครือข่าย', count: 5, tracked: false, known: true }],
  not_in_hosxp: 2,
  ipd: 0,
  hn_mismatch: 1,
  his_ok: true,
}

/** true = แอดมินคนนี้ไม่ได้อยู่ในรายชื่อผู้จัดการผู้ใช้ (USER_MANAGER_USERNAMES) */
let notManager = false
/** URL เต็มของทุกคำขอ (ตรวจพารามิเตอร์ที่ส่งไป) */
const seenUrls: string[] = []
const preAuditData = (scope: string, rule: string, level = '') => {
  const all = [
    { id: 21, vn: '691201000021', hn: '000222111', service_dt: '2026-12-01 09:15:00', pttype: '01', scheme_main: 'UCS', scheme_name: 'หลักประกันสุขภาพแห่งชาติ', pdx: '', income_total: 500, pay_fund: 450, status: 'pending', error_code: null, blocked: true,
      failures: [
        { code: 'PA02', name: 'ไม่มีรหัสโรคหลัก หรือรูปแบบรหัสผิด', level: 'block', reason: 'ยังไม่มีรหัสโรคหลัก' },
        { code: 'PA03', name: 'ไม่มี Authen Code (ยังไม่ปิดสิทธิ)', level: 'block', reason: 'สิทธิ UC ผู้ป่วยนอกต้องยืนยันสิทธิเมื่อสิ้นสุดบริการ แต่ visit นี้ยังไม่มี Authen Code' },
      ], patient_name: 'นายทดสอบ ตรวจก่อนส่ง', patient_cid_masked: '1-XXXX-XXXXX-11-1' },
    { id: 22, vn: '691201000022', hn: '000222112', service_dt: '2026-12-01 10:00:00', pttype: '01', scheme_main: 'UCS', scheme_name: 'หลักประกันสุขภาพแห่งชาติ', pdx: 'N40', income_total: 300, pay_fund: 300, status: 'pending', error_code: null, blocked: false,
      failures: [
        { code: 'PA11', name: 'รหัสโรคไม่สอดคล้องกับเพศ/อายุ หรือไม่มีเพศ/อายุ', level: 'warn', reason: 'โรคหลัก N40 ใช้กับเพศชายเท่านั้น แต่ผู้ป่วยเป็นเพศหญิง' },
      ], patient_name: 'นางทดสอบ ควรตรวจ', patient_cid_masked: '1-XXXX-XXXXX-12-2' },
  ]
  const items = all.filter((x) => (rule ? x.failures.some((f) => f.code === rule) : level === 'block' ? x.blocked : level === 'warn' ? !x.blocked : true))
  return {
    from: '2026-11-27',
    to: '2026-12-03',
    scope,
    rule,
    level,
    items,
    total: items.length,
    summary: { checked: 120, blocked: 9, blocked_amount: 4321.5, warned: 4, warned_amount: 1500, cid_unknown: 0, cid_missing: 2 },
    rules: [
      { code: 'PA01', level: 'block', name: 'เลขบัตรประชาชนไม่ถูกต้อง', c_codes: ['104'], fix: 'แก้เลขบัตร', cases: 2, amount: 900, rep_hits: 0 },
      { code: 'PA02', level: 'block', name: 'ไม่มีรหัสโรคหลัก หรือรูปแบบรหัสผิด', c_codes: ['201', '202'], fix: 'บันทึกรหัสโรคหลัก', cases: 3, amount: 1200, rep_hits: 0 },
      { code: 'PA03', level: 'block', name: 'ไม่มี Authen Code (ยังไม่ปิดสิทธิ)', c_codes: ['349'], fix: 'ให้ผู้ป่วยยืนยันตัวตนปิดสิทธิ', cases: 5, amount: 2221.5, rep_hits: 2 },
      { code: 'PA04', level: 'block', name: 'ไม่มีค่าใช้จ่าย (ยอด 0)', c_codes: ['301'], fix: 'ตรวจค่าใช้จ่าย', cases: 0, amount: 0, rep_hits: 0 },
      { code: 'PA09', level: 'block', name: 'สิทธิ (pttype) ยังไม่ได้จับคู่กับสิทธิหลัก', c_codes: [], fix: 'จับคู่สิทธิ', cases: 0, amount: 0, rep_hits: 0 },
      { code: 'PA11', level: 'warn', name: 'รหัสโรคไม่สอดคล้องกับเพศ/อายุ หรือไม่มีเพศ/อายุ', c_codes: ['204', '205'], fix: 'ตรวจเพศ/วันเกิด', cases: 4, amount: 1500, rep_hits: 1 },
    ],
    backtest: { rep_c: scope === 'all' ? 4 : 0, caught: scope === 'all' ? 3 : 0, caught_block: scope === 'all' ? 2 : 0, uncaught_codes: scope === 'all' ? [{ code: '217', cases: 1 }] : [] },
    patients_ok: true,
  }
}
const monthlyData = (fy: number, month: string) => {
  const mk = (ym: string, over: Record<string, number> = {}) => ({
    month: ym, visits: 0, patients: 0, days_with_data: 0, income: 0, expected: 0, with_rep: 0, unsent_amount: 0, rep_claim: 0, rep_paid: 0,
    days_in_month: 30, days_elapsed: 30, ...over,
  })
  const months = ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09'].map((ym) =>
    ym === '2025-10'
      ? mk(ym, { visits: 1200, patients: 800, days_with_data: 31, days_in_month: 31, days_elapsed: 31, income: 900000, expected: 500000, with_rep: 1100, unsent_amount: 50000, rep_claim: 450000, rep_paid: 300000 })
      : ym === '2025-11'
        ? mk(ym, { visits: 900, patients: 600, days_with_data: 24, expected: 400000, with_rep: 850, unsent_amount: 20000, rep_claim: 380000, rep_paid: 250000 })
        : mk(ym, { days_elapsed: 0 }),
  )
  ;(months[0] as Record<string, unknown>).status = { pending: 100, passed: 1000, partial: 40, denied: 20, error: 40 }
  return {
    fy_be: fy, from: `${fy - 544}-10-01`, to: `${fy - 543}-09-30`, today: '2026-12-03',
    fy_options: [2570, 2569],
    months,
    totals: { visits: 2100, patients: 1300, income: 1500000, expected: 900000, with_rep: 1950, unsent_amount: 70000, rep_claim: 830000, rep_paid: 550000 },
    rep_unmatched: { rows: 3, paid_amount: 1200 },
    detail: month ? { month, days: Array.from({ length: 31 }, (_, i) => ({ date: `${month}-${String(i + 1).padStart(2, '0')}`, future: false, visits: i === 4 ? 70 : 0, patients: i === 4 ? 60 : 0, days_with_data: 1, income: 0, expected: i === 4 ? 21000 : 0, with_rep: 0, unsent_amount: 0, rep_claim: 0, rep_paid: i === 4 ? 12000 : 0 })) } : null,
  }
}
let changeAcked = false
/** ตัวแปรที่ส่งไปกับ sync_run แต่ละครั้ง (ตรวจการแบ่งช่วง) */
function todayYmdStr(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}
const syncBodies: { from: string; to: string }[] = []
const changeRows = () => [
  { id: 7, changed_at: '2026-12-02 10:15:00', fields: ['income', 'pdx'], status_before: 'passed', income_old: 800, income_new: 950, pay_fund_old: 800, pay_fund_new: 950, ack_by: changeAcked ? 'nurse1' : '', ack_at: changeAcked ? '2026-12-03 09:00:00' : null, ack_note: changeAcked ? 'ตรวจแล้ว' : '' },
]
const unsentSummary = {
  from: '2025-09-16',
  to: '2026-12-03',
  today: '2026-12-03',
  rep: { horizon: '2026-08-20', files: 3, last_upload: '2026-11-19 11:02:00' },
  totals: { cases: 1200, with_rep: 900, without_rep: 300, unsent: 250, unsent_amount: 512345.5, likely_missed: 120, likely_missed_amount: 210000, zero_fund: 50 },
  aging: { d15: { cases: 40, amount: 50000 }, d30: { cases: 30, amount: 40000 }, d60: { cases: 60, amount: 150000 }, d90: { cases: 20, amount: 72345.5 }, older: { cases: 100, amount: 200000 } },
  schemes: [
    { scheme_main: 'UCS', name: 'หลักประกันสุขภาพแห่งชาติ', cases: 200, amount: 400000, likely_missed: 100 },
    { scheme_main: '', name: '', cases: 50, amount: 112345.5, likely_missed: 20 },
  ],
  deadlines: [
    { deadline: '2026-12-31', fiscal_year_be: 2569, days_left: 28, cases: 180, amount: 300000, first_date: '2025-10-01', last_date: '2026-09-15' },
    { deadline: '2027-12-31', fiscal_year_be: 2570, days_left: 393, cases: 70, amount: 212345.5, first_date: '2026-09-16', last_date: '2026-12-02' },
  ],
  months: [{ month: '2026-08', cases: 600, with_rep: 450, without_rep: 150, unsent: 130, unsent_amount: 260000, likely_missed: 120, likely_missed_amount: 210000 }],
  coverage: { days: 444, days_missing: 12, gaps: [{ from: '2025-09-16', to: '2025-09-27' }], gap_ranges: 1 },
}
const hisHits = [
  { username: 'somchai.p', name: 'นายสมชาย พยาบาล', disabled: false, added: false, added_role: null, added_active: null },
  { username: 'nurse1', name: 'พยาบาล หนึ่ง', disabled: false, added: true, added_role: 'staff', added_active: true },
  { username: 'old.user', name: 'เก่า พยาบาล', disabled: true, added: false, added_role: null, added_active: null },
]

function mockBackend(role: Role, authSource: 'his' | 'local' = 'his', matchStatus: unknown = { ...matchStatusPending, unmatched: 0, dates: [], pttypes: [], not_in_hosxp: 0, hn_mismatch: 0 }) {
  const calls: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const p = new URL(url, 'http://x').searchParams.get('p') ?? ''
      calls.push(p)
      seenUrls.push(String(url))
      const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) })
      switch (p) {
        case 'me':
          return ok({ username: 'sanc', fullname: 'ทดสอบ ระบบ', role, auth_source: authSource, can_manage_users: !notManager && (role === 'admin' || role === 'superadmin') })
        case 'login': {
          const body = JSON.parse(String(init?.body))
          if (body.password === 'right-password-1') {
            return ok({ token: 'tok', expires_in: 100, user: { username: body.username, fullname: 'ทดสอบ ระบบ', role, auth_source: authSource, can_manage_users: !notManager && (role === 'admin' || role === 'superadmin') } })
          }
          return { ok: false, status: 401, json: async () => ({ success: false, message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' }) }
        }
        case 'code_summary':
          return ok({ error: { total: 577, edited: 0 }, deny: { total: 140, edited: 1 } })
        case 'codes':
          return ok({ items: codeRows, total: 2 })
        case 'users':
          return ok(userRows)
        case 'unsent':
          return ok(unsentSummary)
        case 'case_visit':
          return ok({
            dx: [{ code: 'J00', name: 'Acute nasopharyngitis', primary: true }, { code: 'E119', name: '', primary: false }],
            items: [
              { icode: '1000001', name: 'Paracetamol 500 mg', qty: 20, unit_price: 1.5, amount: 30, paidst: '02', income: '03', income_name: 'ยาและเวชภัณฑ์' },
              { icode: '3000001', name: 'ค่าบริการตรวจ', qty: 1, unit_price: 50, amount: 50, paidst: '01', income: '12', income_name: 'ค่าบริการอื่น' },
            ],
            items_total: 80, items_count: 2, items_truncated: false,
            rights: [{ pttype: '01', pttype_name: 'UCS ในเครือข่าย', used: true, hospmain: '10741', hospmain_name: 'รพ.วชิระภูเก็ต', hospsub: '', hospsub_name: '', auth_code: 'PP123456', claim_code: '', ucae_code: '', project_code: '' }],
            warnings: ['อ่านชื่อโรค (icd101) ไม่ได้'],
          })
        case 'case_changes':
          return ok({ cases: changeAcked ? 0 : 3, changes: changeAcked ? 0 : 4, last_changed: '2026-12-02 10:15:00', pay_fund_delta: 1200 })
        case 'case_change_ack':
          changeAcked = true
          return ok({ acked: 1 })
        case 'monthly': {
          const u = new URL(url, 'http://x').searchParams
          return ok(monthlyData(Number(u.get('fy')) || 2570, u.get('m') ?? ''))
        }
        case 'pre_audit': {
          const u = new URL(url, 'http://x').searchParams
          return ok(preAuditData(u.get('t') ?? 'pending', u.get('rule') ?? '', u.get('lv') ?? ''))
        }
        case 'his_users':
          return ok(hisHits)
        case 'pttype_map':
          return ok({ items: pttypeRows, total: 120, counts: { unmapped: 1, guess: 1, confirmed: 0, tracked: 1, last_sync: '2026-11-19 10:00:00', hidden_inactive: 305 } })
        case 'schemes':
          return ok(schemeRows)
        case 'pttype_sync':
          return ok({ total: 436, new: 436 })
        case 'pttype_save':
          return ok(null)
        case 'logout':
          return ok(null)
        case 'rep_files':
          return ok([
            { id: 1, filename: 'eclaim_10741_OP_25690929_150520540.xls', hcode: '10741', case_type: 'OP', send_date: '2026-09-29', rep_no: '690900679', status: 'committed', case_count: 407, pass_count: 402, fail_count: 5, total_claim: 634076.25, total_paid: 312348.57, reconciled: true, uploaded_by: 'nurse1', uploaded_at: '2026-11-19 11:00:00', committed_at: '2026-11-19 11:02:00' },
          ])
        case 'rep_upload':
          return ok(repPreview)
        case 'rep_commit':
          return ok({ cases: 407 })
        case 'fund_summary':
          return ok(fundSummary)
        case 'rep_cases':
          if (new URL(url, 'http://x').searchParams.get('v') === 'resolved') {
            return ok({ total: 1, items: [{ id: 4, rep_file_id: 1, rep_no: '690800100', tran_id: '825155111', seq_no: '690801090000', hn: '001556700', an: '', case_type: 'OP', service_dt: '2026-08-01 09:00:00', error_code: '438', error_class: 'c', status: 'error', fund_main: '', scheme_main: 'UCS', claim_amount: 500, paid_amount: 0, remark: null, osr_deadline: null, error_desc: 'ไม่มีข้อมูลการยืนยันสิทธิ', error_fix: null, item_count: 0, prev_count: 0, new_rep_no: '690900700', new_status: 'passed', new_error_code: '-' }] })
          }
          return ok({ total: 1, items: [{ prev_count: 1, id: 5, rep_file_id: 1, rep_no: '690900679', tran_id: '825155697', seq_no: '690820174118', hn: '001556708', an: '', case_type: 'OP', service_dt: '2026-08-20 17:41:18', error_code: '217', error_class: 'c', status: 'error', fund_main: '', scheme_main: 'UCS', claim_amount: 2445, paid_amount: 0, remark: null, osr_deadline: null, error_desc: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด', error_fix: 'ตรวจสอบการให้รหัสโรค', item_count: 0 }] })
        case 'rep_case':
          return ok({ case: { id: 5, rep_no: '690900679', tran_id: '825155697', seq_no: '690820174118', hn: '001556708', an: '', case_type: 'OP', service_dt: '2026-08-20 17:41:18', discharge_dt: null, error_code: '217', error_class: 'c', status: 'error', fund_main: '', fund_sub: '', scheme_main: 'UCS', scheme_sub: '', claim_amount: 2445, paid_amount: 0, late_pct: 0, drg: '', rw: 0, adjrw: 0, remark: null, audit_result: null, invoice_no: '', osr_deadline: null, error_desc: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด', error_fix: 'ตรวจสอบการให้รหัสโรค', item_count: 0 }, items: [], history: [
            { id: 5, rep_no: '690900679', status: 'error', error_code: '217', claim_amount: 2445, paid_amount: 0, rep_date: '2026-09-29', current: true },
            { id: 3, rep_no: '690800050', status: 'error', error_code: '349', claim_amount: 2445, paid_amount: 0, rep_date: '2026-08-25', current: false },
          ] })
        case 'cases':
          return ok({
            total: 2,
            from: '2026-11-13',
            to: '2026-11-19',
            items: [
              { id: 11, vn: '691118000111', hn: '000111222', service_dt: '2026-11-18 09:30:00', pttype: '01', scheme_main: 'UCS', scheme_sub: '', scheme_name: 'หลักประกันสุขภาพแห่งชาติ (บัตรทอง)', dept: '001', pdx: 'J00', sex: 'F', age_y: 30, income_total: 1250, uc_money: 0, paid_money: 300, pay_fund: 950, pay_self_claimable: 100, pay_self_other: 200, funds: [{ code: 'HC16 WALKIN', name: 'OP Anywhere (30 บาทรักษาทุกที่)', status: 'check', reason: 'หน่วยบริการประจำเป็น 10999 · ยังไม่พบ Authen Code' }], patient_name: 'นายสมชาย ทดสอบ', patient_cid_masked: '1-XXXX-XXXXX-10-1', auth_code: 'PP123', status: 'pending', match_method: '', last_sync_at: '2026-11-19 08:00:00', result_id: null, error_code: null, error_class: null, rep_claim: null, rep_paid: null, rep_fund: null, rep_no: null, error_desc: null },
              { id: 12, vn: '691118000222', hn: '000333444', service_dt: '2026-11-18 10:00:00', pttype: '01', scheme_main: 'UCS', scheme_sub: '', scheme_name: 'หลักประกันสุขภาพแห่งชาติ (บัตรทอง)', dept: '001', pdx: 'N39.0', sex: 'M', age_y: 60, income_total: 800, uc_money: 0, paid_money: 0, pay_fund: 800, pay_self_claimable: 0, pay_self_other: 0, funds: [], patient_name: 'นางสาวสมหญิง ตัวอย่าง', patient_cid_masked: '1-XXXX-XXXXX-10-2', auth_code: '', status: 'error', match_method: 'seq_hn', last_sync_at: '2026-11-19 08:00:00', result_id: 5, error_code: '217', error_class: 'c', rep_claim: 800, rep_paid: 0, rep_fund: '', rep_no: '690900679', error_desc: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด' },
            ],
            summary: { all: 2, by_status: { pending: 1, passed: 0, partial: 0, denied: 0, error: 1 }, income: 2050, last_sync: '2026-11-19 08:00:00', pay_fund: 1750, pay_self_claimable: 100, pay_self_other: 200 },
            schemes: [{ scheme_main: 'UCS', name: 'หลักประกันสุขภาพแห่งชาติ', cases: 2 }],
            patients_ok: true,
          })
        case 'case':
          return ok({
            case: { id: 12, vn: '691118000222', hn: '000333444', an: '', sex: 'M', age_y: 60, service_dt: '2026-11-18 10:00:00', pttype: '01', scheme_main: 'UCS', scheme_sub: '', hospmain: '10741', hospsub: '10741', dept: '001', spclty: '01', pdx: 'N39.0', income_total: 800, uc_money: 0, paid_money: 0, pay_fund: 800, pay_self_claimable: 0, pay_self_other: 0, funds: [{ code: 'PP ฝากครรภ์ (ANC)', name: 'PP · ฝากครรภ์ (ANC)', status: 'likely', reason: 'รหัสโรค Z321 ตรงรายการ PP ข้อ 2 · ส่งผ่าน E-Claim' }], patient_name: 'นางสาวสมหญิง ตัวอย่าง', patient_cid_masked: '1-XXXX-XXXXX-10-2', auth_code: '', claim_code: '', ucae_code: '', project_code: '', status: 'error', match_method: 'seq_hn', matched_at: '2026-11-19 08:00:00', last_sync_at: '2026-11-19 08:00:00', result_id: 5, audit: [{ code: 'PA03', name: 'ไม่มี Authen Code (ยังไม่ปิดสิทธิ)', reason: 'สิทธิ UC ผู้ป่วยนอกต้องยืนยันสิทธิเมื่อสิ้นสุดบริการ แต่ visit นี้ยังไม่มี Authen Code', level: 'block', fix: 'ให้ผู้ป่วยยืนยันตัวตนปิดสิทธิ', c_codes: ['349'] }], audit_cid_checked: true, changes: changeRows() },
            charges: [{ income: '03', name: 'ค่ายา', amount: 500, items: 3 }, { income: '06', name: 'ค่าตรวจทางห้องปฏิบัติการ', amount: 300, items: 2 }],
            result: { id: 5, rep_no: '690900679', tran_id: '825155697', error_code: '217', error_class: 'c', status: 'error', fund_main: '', fund_sub: '', claim_amount: 800, paid_amount: 0, remark: null, osr_deadline: null, error_desc: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด', error_fix: 'ตรวจสอบการให้รหัสโรค' },
            results: [
              { id: 5, rep_no: '690900679', tran_id: '825155697', error_code: '217', error_class: 'c', status: 'error', fund_main: '', fund_sub: '', claim_amount: 800, paid_amount: 0, remark: null, osr_deadline: null, error_desc: 'รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีการคุมกำเนิด', error_fix: 'ตรวจสอบการให้รหัสโรค', rep_date: '2026-09-29', current: true, superseded_by: null },
              { id: 3, rep_no: '690800050', tran_id: '825155697', error_code: '349', error_class: 'c', status: 'error', fund_main: '', fund_sub: '', claim_amount: 800, paid_amount: 0, remark: null, osr_deadline: null, error_desc: 'ไม่มี Authen Code', error_fix: null, rep_date: '2026-08-25', current: false, superseded_by: 5, superseded_rep_no: '690900679', superseded_status: 'error' },
            ],
          })
        case 'case_cid':
          return ok({ cid: '1100100100101', cid_formatted: '1-1001-00100-10-1' })
        case 'adp_items':
          return ok({
            flags: [
              { flag: 'DRUG_DELIVERY', label: 'ส่งยาถึงบ้าน (HC14 DRUG_DELIVERY)' },
              { flag: 'TELEMED', label: 'บริการสาธารณสุขทางไกล (HC15 TELEMED)' },
              { flag: 'SPECC', label: 'LAB นอกหน่วยบริการ (SPECC)' },
            ],
            his_ok: true,
            items: [
              { id: 1, flag: 'DRUG_DELIVERY', icode: '3034119', note: 'รับยาที่บ้าน', active: true, updated_by: 'system', updated_at: '2026-11-19 10:00:00', his_name: 'รับยาที่บ้าน (HMD)' },
              { id: 2, flag: 'TELEMED', icode: '3039999', note: '', active: false, updated_by: 'sanc', updated_at: '2026-11-19 11:00:00', his_name: null },
            ],
          })
        case 'adp_lookup':
          return ok({ icode: '3034580', name: 'SPECC ค่าบริการเก็บสิ่งส่งตรวจ' })
        case 'adp_item_save':
          return ok({ id: 3 })
        case 'adp_item_delete':
          return ok(null)
        case 'match_run':
          return ok({ matched_results: 3, matched_cases: 3, by_method: { seq_hn: 0, pid_time: 3, pid_date: 0 }, hn_mismatch: 0, unmatched_results: 0, pending_cases: 0 })
        case 'match_status':
          return ok(matchStatus)
        case 'sync_for_rep': {
          const n = calls.filter((c) => c === 'sync_for_rep').length
          return ok({ dates_done: 2, dates_left: n >= 2 ? 0 : 1, seen: 100, new: 100, matched: 50 })
        }
        case 'sync_today':
          return ok({ from: '2026-11-19', to: '2026-11-19', seen: 30, new: 30, changed: 0, missing: 0, matched: 0 })
        case 'sync_run':
          syncBodies.push(JSON.parse(String(init?.body)))
          return ok({ from: '2026-11-13', to: '2026-11-19', seen: 120, new: 100, changed: 3, missing: 1, matched: 40 })
        case 'usage_stats':
          return ok({
            days: 30,
            summary: { active_now: 3, active_users: 2, logins_today: 7, users_today: 5, users_7d: 9, users_30d: 12, failed_today: 1, requests_today: 340 },
            daily: [
              { date: '2026-11-18', logins: 4, users: 3, requests: 120, failed: 0 },
              { date: '2026-11-19', logins: 7, users: 5, requests: 340, failed: 1 },
            ],
            hourly: Array.from({ length: 24 }, (_, h) => ({ hour: h, requests: h === 9 ? 80 : 0 })),
            top_users: [{ username: 'claim1', fullname: 'เจ้าหน้าที่เคลม', logins: 6, requests: 210, last_seen: '2026-11-19 10:30:00', minutes: 135 }],
            top_actions: [{ action: 'codes', requests: 150, users: 4 }],
            session_rules: { idle_minutes: 60, max_hours: 8, retention_days: 365 },
          })
        case 'usage_sessions':
          return ok([
            { username: 'claim1', fullname: 'เจ้าหน้าที่เคลม', login_at: '2026-11-19 09:00:00', last_seen_at: '2026-11-19 10:30:00', ended_at: null, end_reason: '', ip: '10.0.0.5', user_agent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120', request_count: 55, status: 'active' },
            { username: 'nurse1', fullname: 'พยาบาล', login_at: '2026-11-18 08:00:00', last_seen_at: '2026-11-18 09:10:00', ended_at: '2026-11-18 09:10:00', end_reason: 'idle', ip: '10.0.0.9', user_agent: '', request_count: 12, status: 'idle' },
          ])
        default:
          return { ok: false, status: 404, json: async () => ({ success: false, message: 'ไม่พบ' }) }
      }
    }),
  )
  return calls
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('แอป', () => {
  beforeEach(() => {
    localStorage.clear()
    changeAcked = false
    syncBodies.length = 0
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    notManager = false
    seenUrls.length = 0
  })

  it('ยังไม่ล็อกอิน → ไปหน้าเข้าสู่ระบบ', async () => {
    mockBackend('staff')
    renderAt('/codes')
    expect(await screen.findByRole('heading', { name: 'เข้าสู่ระบบ' })).toBeInTheDocument()
  })

  it('รหัสผิด → แสดงข้อความในหน้า (role=alert) และไม่เข้าระบบ', async () => {
    mockBackend('staff')
    renderAt('/login')
    await userEvent.type(screen.getByLabelText('ชื่อผู้ใช้'), 'u1')
    await userEvent.type(screen.getByLabelText('รหัสผ่าน'), 'wrong')
    await userEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง')
    expect(screen.getByRole('heading', { name: 'เข้าสู่ระบบ' })).toBeInTheDocument()
  })

  it('รหัสถูก → เข้าหน้าแรก มีเครดิตท้ายหน้าและปี พ.ศ. จากเครื่อง', async () => {
    mockBackend('staff')
    renderAt('/login')
    await userEvent.type(screen.getByLabelText('ชื่อผู้ใช้'), 'u1')
    await userEvent.type(screen.getByLabelText('รหัสผ่าน'), 'right-password-1')
    await userEvent.click(screen.getByRole('button', { name: 'เข้าสู่ระบบ' }))
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    const year = new Date().getFullYear() + 543
    expect(screen.getByText(new RegExp(`© ${year} โรงพยาบาลวชิระภูเก็ต`))).toBeInTheDocument()
    expect(screen.getByText('พัฒนาโดย กลุ่มงานสุขภาพดิจิทัล')).toBeInTheDocument()
  })

  it('ผู้ชมเห็นรายการรหัสแต่ไม่มีปุ่มแก้ไข/เพิ่มรหัส', async () => {
    setToken('tok')
    mockBackend('viewer')
    renderAt('/codes')
    expect(await screen.findByText('217')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /แก้ไขรหัส/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /เพิ่มรหัส/ })).not.toBeInTheDocument()
  })

  it('หัวหน้างานเห็นปุ่มแก้ไข และเปิดฟอร์มแก้รหัสได้', async () => {
    setToken('tok')
    mockBackend('lead')
    renderAt('/codes')
    const row = (await screen.findByText('217')).closest('tr')!
    await userEvent.click(within(row).getByRole('button', { name: 'แก้ไขรหัส 217' }))
    const dialog = await screen.findByRole('dialog', { name: 'แก้ไขรหัส 217' })
    expect(within(dialog).getByLabelText('ความหมาย')).toHaveValue('รหัสโรคหรือหัตถการไม่สัมพันธ์กับวิธีคุมกำเนิด')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('เจ้าหน้าที่พิมพ์ URL หน้าผู้ใช้งานตรงๆ → เด้งกลับหน้าแรก โดยไม่ยิง API users', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/users')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('users')
  })

  it('หน้าที่ไม่มีในเมนู (เช่น งานของฉัน/งวดส่ง ที่เอาออกแล้ว) พิมพ์ URL ตรงๆ → กลับหน้าแรก', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/my-work')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(screen.queryByText('กำลังพัฒนา')).not.toBeInTheDocument()
  })

  it('หน้าเข้าสู่ระบบไม่มีกล่องอธิบายสิทธิ และบอกว่ารหัสผ่านเปลี่ยนที่ HIS', async () => {
    mockBackend('staff')
    renderAt('/login')
    expect(await screen.findByText(/รหัสผ่านเปลี่ยนที่ HIS/)).toBeInTheDocument()
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('บัญชี HOSxP ไม่มีฟอร์มเปลี่ยนรหัสผ่าน (บอกให้ไปเปลี่ยนที่ HOSxP)', async () => {
    setToken('tok')
    mockBackend('staff', 'his')
    renderAt('/account')
    expect(await screen.findByText(/ให้เปลี่ยนที่โปรแกรม HOSxP/)).toBeInTheDocument()
    expect(screen.queryByLabelText('รหัสผ่านเดิม')).not.toBeInTheDocument()
  })

  it('บัญชีสำรอง (local) มีฟอร์มเปลี่ยนรหัสผ่าน', async () => {
    setToken('tok')
    mockBackend('staff', 'local')
    renderAt('/account')
    expect(await screen.findByLabelText('รหัสผ่านเดิม')).toBeInTheDocument()
  })

  it('แอดมินธรรมดาแก้บัญชีผู้ดูแล/ผู้ดูแลสูงสุดไม่ได้ และเลือกบทบาทผู้ดูแลไม่ได้', async () => {
    setToken('tok')
    mockBackend('admin')
    renderAt('/users')
    expect(await screen.findByText('nurse1')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'แก้ไขผู้ใช้ sanc' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'แก้ไขผู้ใช้ claim1' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'แก้ไขผู้ใช้ nurse1' }))
    const dialog = await screen.findByRole('dialog')
    const options = within(dialog).getAllByRole('option').map((o) => o.textContent)
    expect(options.join('|')).not.toMatch(/ผู้ดูแลระบบ|ผู้ดูแลสูงสุด/)
    expect(within(dialog).queryByLabelText(/รหัสผ่านที่ใช้เข้าสู่ระบบ/)).not.toBeInTheDocument()
  })

  it('ผู้ดูแลสูงสุดแก้ได้ทุกบัญชี เลือกบทบาทผู้ดูแลและบัญชีสำรองได้', async () => {
    setToken('tok')
    mockBackend('superadmin')
    renderAt('/users')
    await userEvent.click(await screen.findByRole('button', { name: 'แก้ไขผู้ใช้ claim1' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getAllByRole('option').map((o) => o.textContent).join('|')).toMatch(/ผู้ดูแลสูงสุด/)
    expect(within(dialog).getByLabelText(/รหัสผ่านที่ใช้เข้าสู่ระบบ/)).toBeInTheDocument()
  })

  it('หน้าสิทธิการรักษา: แสดงสิทธิจาก HOSxP, ดึงสิทธิได้, จับคู่แล้วบันทึกได้', async () => {
    setToken('tok')
    const calls = mockBackend('admin')
    renderAt('/schemes')
    expect(await screen.findByRole('heading', { name: 'สิทธิการรักษา', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('UC บัตรทอง')).toBeInTheDocument()
    // แสดงทั้งหมดเป็นค่าเริ่มต้น + มีตัวแบ่งหน้า (120 สิทธิ / 50 ต่อหน้า = 3 หน้า) เรียงตามรหัส
    expect(screen.getByLabelText(/ซ่อนสิทธิที่เลิกใช้/)).not.toBeChecked()
    expect(screen.getByText(/หน้า 1 \/ 3 · ทั้งหมด 120 สิทธิ \(เรียงตามรหัส\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ถัดไป' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'ก่อนหน้า' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'ดึงสิทธิจาก HOSxP' }))
    await waitFor(() => expect(calls).toContain('pttype_sync'))
    await userEvent.click(screen.getByRole('button', { name: /จับคู่สิทธิ 09/ }))
    const dialog = await screen.findByRole('dialog', { name: 'จับคู่สิทธิ 09' })
    expect(within(dialog).getByLabelText('สิทธิหลัก')).toHaveValue('')
    await userEvent.selectOptions(within(dialog).getByLabelText('สิทธิหลัก'), 'SSS')
    await userEvent.click(within(dialog).getByRole('button', { name: 'บันทึกและยืนยัน' }))
    await waitFor(() => expect(calls).toContain('pttype_save'))
  })

  it('ผู้ดูข้อมูล (viewer) พิมพ์ URL หน้าสิทธิการรักษาตรงๆ → เด้งกลับหน้าแรก ไม่ยิง API', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/schemes')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('pttype_map')
  })

  it('เจ้าหน้าที่ (staff) เปิดหน้าสิทธิการรักษาได้ และเห็นเมนูตั้งค่า', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/schemes')
    expect(await screen.findByRole('heading', { name: 'สิทธิการรักษา', level: 1 })).toBeInTheDocument()
    expect(calls).toContain('pttype_map')
    expect(screen.getByRole('link', { name: /รายการพิเศษ \(ADP\)/ })).toBeInTheDocument()
  })

  it('ผู้ดูแลสูงสุดเปิดหน้าสถิติการใช้งานได้: เห็นภาพรวม กราฟ ผู้ใช้ และประวัติเข้าสู่ระบบ', async () => {
    setToken('tok')
    const calls = mockBackend('superadmin')
    renderAt('/usage')
    expect(await screen.findByRole('heading', { name: 'สถิติการใช้งาน', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('ใช้งานอยู่ตอนนี้')).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /ผู้ใช้ไม่ซ้ำรายวัน/ })).toBeInTheDocument()
    expect(screen.getByText(/ไม่มีการใช้งาน|เกิน 60 นาที/)).toBeInTheDocument()
    expect(await screen.findByText('ถูกตัด (ไม่ใช้งาน)')).toBeInTheDocument()
    expect(screen.getByText('ใช้งานอยู่')).toBeInTheDocument()
    expect(calls).toContain('usage_stats')
    expect(calls).toContain('usage_sessions')
  })

  it('แอดมินธรรมดาเปิดหน้าสถิติการใช้งานไม่ได้ (เด้งกลับ ไม่ยิง API) และไม่เห็นเมนู', async () => {
    setToken('tok')
    const calls = mockBackend('admin')
    renderAt('/usage')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('usage_stats')
    expect(screen.queryByRole('link', { name: /สถิติการใช้งาน/ })).not.toBeInTheDocument()
  })

  it('เซิร์ฟเวอร์ตอบ 401 หมดเวลาไม่ใช้งาน → กลับหน้าเข้าสู่ระบบพร้อมบอกเหตุ', async () => {
    setToken('tok')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 401,
        json: async () => ({ success: false, code: 'token_expired', message: 'ไม่มีการใช้งานเกิน 60 นาที ระบบออกจากระบบให้เพื่อความปลอดภัย' }),
      })),
    )
    renderAt('/codes')
    expect(await screen.findByRole('heading', { name: 'เข้าสู่ระบบ' })).toBeInTheDocument()
    expect(await screen.findByText(/ไม่มีการใช้งานเกิน 60 นาที/)).toBeInTheDocument()
  })

  it('หน้าแรก (แดชบอร์ด): เจ้าหน้าที่เห็นสิ่งที่ต้องจัดการ ตัวเลขปีงบ และกราฟรายเดือน', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/')
    // สิ่งที่ต้องจัดการ: กำหนดส่งจริงจากเคสค้าง (ไม่ใช่ตัวเลขฝังในโค้ด)
    const todo = await screen.findByRole('region', { name: 'ต้องจัดการ / ติดตาม' })
    expect(await within(todo).findByText('เหลือ 28 วัน')).toBeInTheDocument()
    expect(within(todo).getByText(/ส่งได้ถึง 31 ธ\.ค\. 2569/)).toBeInTheDocument()
    expect(within(todo).getByText('210,000.00 ฿')).toBeInTheDocument()
    expect(within(todo).getByText(/ห้ามส่ง 9 · ควรตรวจ 4/)).toBeInTheDocument()
    // ภาพรวมปีงบ + กราฟ
    const fy = await screen.findByRole('region', { name: /ตัวเลขปีงบ/ })
    expect(within(fy).getByText('2,100 ครั้ง')).toBeInTheDocument()
    expect(within(fy).getByText('ยังไม่ได้ส่งเบิก (ยังไม่มีผล REP)')).toBeInTheDocument()
    expect(within(fy).getByText('150 visit')).toBeInTheDocument()
    expect(within(fy).getByText('900,000.00')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'ผู้ใช้บริการรายเดือน' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'ยอดที่ควรเบิกเทียบกับที่ได้รับ' })).toBeInTheDocument()
    // ขอตรวจก่อนส่งแบบสรุป (ไม่ดึงรายการเคส/ชื่อผู้ป่วย)
    const req = seenUrls.map((x) => new URL(x, 'http://x')).filter((x) => x.searchParams.get('p') === 'pre_audit').pop()
    expect(req?.searchParams.get('s')).toBe('1')
  })

  it('หน้าแรก: กราฟวิเคราะห์ 6 ชุด (สถานะรายเดือน · % ชดเชย · อายุเคสค้าง · กฎที่เจอบ่อย · รายกองทุน · รหัส C/DENY)', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/')
    const status = await screen.findByRole('region', { name: 'สถานะเคสรายเดือน' })
    expect(within(status).queryByText(/ต้องอัปเดตเซิร์ฟเวอร์/)).not.toBeInTheDocument()
    expect(within(status).getByLabelText(/ผ่าน 1,000/)).toBeInTheDocument()
    const rate = screen.getByRole('region', { name: 'อัตราได้รับชดเชยรายเดือน' })
    expect(within(rate).getByText(/ทั้งปีงบ 66\.3%/)).toBeInTheDocument()
    const aging = await screen.findByRole('list', { name: 'ยอดที่ยังไม่มีผล REP แยกตามอายุเคส' })
    expect(within(aging).getAllByText(/200,000\.00/).length).toBeGreaterThan(0)
    expect(within(aging).getByText('เกิน 90 วัน')).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'กฎตรวจก่อนส่งที่เจอบ่อย' })).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'ยอดรายกลุ่มกองทุนจาก REP' })).toBeInTheDocument()
    const errs = screen.getByRole('region', { name: 'รหัส C และ DENY ที่เจอบ่อย' })
    expect(within(errs).getByText('217')).toBeInTheDocument()
    expect(within(errs).getByText(/1 รายการ/)).toBeInTheDocument()
  })

  it('หน้าแรก: ผู้ดูข้อมูลเห็นกราฟวิเคราะห์ แต่ไม่เห็นกราฟกฎตรวจก่อนส่ง', async () => {
    setToken('tok')
    mockBackend('viewer')
    renderAt('/')
    expect(await screen.findByRole('region', { name: 'สถานะเคสรายเดือน' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'กฎตรวจก่อนส่งที่เจอบ่อย' })).not.toBeInTheDocument()
  })

  it('หน้าแรก (แดชบอร์ด): ผู้ดูข้อมูลเห็นตัวเลขภาพรวม แต่ไม่ยิง/ไม่เห็นส่วนตรวจก่อนส่ง', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/')
    expect(await screen.findByRole('region', { name: /ตัวเลขปีงบ/ })).toBeInTheDocument()
    expect(screen.queryByText(/ตรวจก่อนส่ง \(7 วันล่าสุด\)/)).not.toBeInTheDocument()
    expect(calls).not.toContain('pre_audit')
  })

  it('หน้าแรก: เจ้าหน้าที่เห็นการ์ด "แก้หลังส่งเบิก" ลิงก์ไปแท็บในรายการเคส', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/')
    const todo = await screen.findByRole('region', { name: 'ต้องจัดการ / ติดตาม' })
    expect(await within(todo).findByText('3 visit')).toBeInTheDocument()
    expect(within(todo).getByRole('link', { name: /ดูเคสที่แก้หลังส่ง/ }).getAttribute('href')).toMatch(/^\/cases\?tab=changed&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/)
  })

  it('หน้าแรก: ผู้ดูข้อมูลไม่เห็นการ์ดแก้หลังส่งเบิก และไม่ยิง API', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/')
    await screen.findByRole('region', { name: /ตัวเลขปีงบ/ })
    expect(screen.queryByText('แก้หลังส่งเบิก')).not.toBeInTheDocument()
    expect(calls).not.toContain('case_changes')
  })

  it('รายละเอียดเคส: เห็นประวัติแก้หลังส่ง (กลุ่มข้อมูล ยอดเดิม→ใหม่) กดรับทราบแล้วส่งไปที่ API', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/pre-submit')
    await userEvent.click(await screen.findByRole('button', { name: 'เปิดเคส VN 691201000021' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('heading', { name: 'ข้อมูลเปลี่ยนหลังส่งเบิก' })).toBeInTheDocument()
    expect(within(dialog).getByText(/ค่าใช้จ่ายรวม, รหัสโรค/)).toBeInTheDocument()
    expect(within(dialog).getByText(/800\.00 → 950\.00 บาท/, { exact: false })).toBeInTheDocument()
    expect(within(dialog).getByText('รอตรวจ')).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('หมายเหตุการรับทราบ'), 'ตรวจแล้ว')
    await userEvent.click(within(dialog).getByRole('button', { name: 'รับทราบ ตรวจแล้ว' }))
    await waitFor(() => expect(calls).toContain('case_change_ack'))
    expect(await within(dialog).findByText('รับทราบแล้ว')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'รับทราบ ตรวจแล้ว' })).not.toBeInTheDocument()
  })

  it('รายละเอียดเคส: ประวัติ visit/รายการยา และสิทธิ-Authen ไม่โหลดจนกว่าจะกดดู แล้วแสดงสดจาก HOSxP ซ่อนได้', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/pre-submit')
    await userEvent.click(await screen.findByRole('button', { name: 'เปิดเคส VN 691201000021' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByRole('button', { name: 'ดูประวัติ visit และรายการยา/หัตถการ' })).toBeInTheDocument()
    expect(calls).not.toContain('case_visit')
    expect(within(dialog).queryByText('Paracetamol 500 mg')).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'ดูประวัติ visit และรายการยา/หัตถการ' }))
    expect(await within(dialog).findByText('Paracetamol 500 mg')).toBeInTheDocument()
    expect(within(dialog).getByText('Acute nasopharyngitis')).toBeInTheDocument()
    expect(within(dialog).getByText('โรคหลัก')).toBeInTheDocument()
    expect(within(dialog).getByText('ลูกหนี้สิทธิ')).toBeInTheDocument()
    expect(within(dialog).getByText(/อ่านชื่อโรค \(icd101\) ไม่ได้/)).toBeInTheDocument()
    // ยอดรวมใน HOSxP (80) ไม่ตรงกับที่ดึงมาเก็บ (800) → เตือน
    expect(within(dialog).getByText(/ไม่ตรงกับค่าใช้จ่ายรวมที่ระบบดึงมาเก็บ/)).toBeInTheDocument()
    // ส่วนสิทธิยังไม่เปิด จนกว่าจะกด (ใช้ข้อมูลชุดเดียวกัน ไม่ยิงซ้ำ)
    expect(within(dialog).queryByText('PP123456')).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'ดูสิทธิและ Authen' }))
    expect(await within(dialog).findByText('PP123456')).toBeInTheDocument()
    expect(within(dialog).getByText('ใช้ใน visit นี้')).toBeInTheDocument()
    expect(within(dialog).getByText('รพ.วชิระภูเก็ต (10741)')).toBeInTheDocument()
    expect(calls.filter((c) => c === 'case_visit').length).toBe(1)
    await userEvent.click(within(dialog).getByRole('button', { name: 'ซ่อนประวัติ visit' }))
    expect(within(dialog).queryByText('Paracetamol 500 mg')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'ดูประวัติ visit และรายการยา/หัตถการ' })).toBeInTheDocument()
  })

  it('กดออกจากระบบ → แจ้งเซิร์ฟเวอร์ปิดเซสชันและกลับหน้าเข้าสู่ระบบ', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/')
    await userEvent.click(await screen.findByRole('button', { name: 'ออกจากระบบ' }))
    expect(await screen.findByRole('heading', { name: 'เข้าสู่ระบบ' })).toBeInTheDocument()
    expect(calls).toContain('logout')
  })

  it('อัปโหลด REP: เลือกไฟล์ → เห็นตัวอย่าง (ตรงกับ Summary) → ยืนยันบันทึก', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/rep-upload')
    expect(await screen.findByRole('heading', { name: 'อัปโหลดไฟล์ REP' })).toBeInTheDocument()
    const file = new File([new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], 'eclaim_10741_OP_25690929_150520540.xls', { type: 'application/vnd.ms-excel' })
    await userEvent.upload(screen.getByLabelText('เลือกไฟล์ REP (.xls)'), file)
    expect(await screen.findByRole('heading', { name: 'ตัวอย่างก่อนบันทึก' })).toBeInTheDocument()
    expect(screen.getByText(/✓ ตรงกัน/)).toBeInTheDocument()
    expect(screen.getAllByText('308,045.82').length).toBeGreaterThan(0)
    expect(screen.getByText(/D566 ยังไม่มีความหมาย/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /ยืนยันบันทึก 407 เคส/ }))
    await waitFor(() => expect(calls).toContain('rep_commit'))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'ตัวอย่างก่อนบันทึก' })).not.toBeInTheDocument())
  })

  it('อัปโหลด REP: ยอดไม่ตรงกับ Summary → ปุ่มบันทึกถูกล็อกจนกว่าจะติ๊กรับทราบ', async () => {
    setToken('tok')
    mockBackend('staff')
    // ใช้ตัวอย่างที่ยอดไม่ตรง
    const bad = { ...repPreview, checks: { reconciled: false, per_rep: [{ ...repPreview.checks.per_rep[0], paid_ok: false, detail: { ...repPreview.checks.per_rep[0].detail, paid: 300000 } }] } }
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if ((new URL(url, 'http://x').searchParams.get('p') ?? '') === 'rep_upload') return { ok: true, status: 200, json: async () => ({ success: true, data: bad }) }
      return base(url, init)
    }))
    renderAt('/rep-upload')
    await userEvent.upload(await screen.findByLabelText('เลือกไฟล์ REP (.xls)'), new File([new Uint8Array([1])], 'x.xls'))
    expect(await screen.findByText(/✗ ไม่ตรง/)).toBeInTheDocument()
    const commit = screen.getByRole('button', { name: /ยืนยันบันทึก/ })
    expect(commit).toBeDisabled()
    await userEvent.click(screen.getByLabelText(/รับทราบว่ายอดไม่ตรง/))
    expect(commit).toBeEnabled()
  })

  it('ผู้ชมเปิดหน้าอัปโหลด REP ไม่ได้ (เด้งกลับ ไม่ยิง API) แต่ดูผลรายกองทุนได้', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/rep-upload')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('rep_files')
  })

  it('ผลรายกองทุน: แสดงยอดรายกลุ่มตามชีต Summary และรายการไฟล์', async () => {
    setToken('tok')
    mockBackend('viewer')
    renderAt('/funds')
    expect(await screen.findByRole('heading', { name: 'ผลรายกองทุน', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('121,953.00')).toBeInTheDocument()
    expect(screen.getByText('143,752.82')).toBeInTheDocument()
    expect(screen.getByText('312,348.57', { selector: '.stat__value' })).toBeInTheDocument()
    expect(screen.getAllByText(/ปีงบ 2569/).length).toBeGreaterThan(0)
    expect(screen.getByRole('table', { name: /ไฟล์ REP ที่รวม/ })).toBeInTheDocument()
  })

  it('เคสที่ติดจาก REP: แสดงรหัสพร้อมความหมาย และเปิดรายละเอียดได้', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/rep-issues')
    expect(await screen.findByRole('heading', { name: 'เคสที่ติดจาก REP', level: 1 })).toBeInTheDocument()
    expect((await screen.findAllByText(/รหัสโรคหรือหัตถการไม่สัมพันธ์/)).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'ดูรายละเอียดเคส 825155697' }))
    const dialog = await screen.findByRole('dialog', { name: 'เคส 825155697' })
    expect(within(dialog).getByText(/วิธีแก้: ตรวจสอบการให้รหัสโรค/)).toBeInTheDocument()
  })

  it('เคสที่ติดจาก REP: แก้แล้วส่งใหม่ — ผลปัจจุบันบอกครั้งที่ส่ง, แท็บแยกผลเดิมพร้อม REP ใหม่, รายละเอียดมีประวัติทุกครั้ง', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/rep-issues')
    expect(await screen.findByText('ส่งครั้งที่ 2')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'ดูรายละเอียดเคส 825155697' }))
    const dialog = await screen.findByRole('dialog', { name: 'เคส 825155697' })
    expect(within(dialog).getByRole('heading', { name: 'การส่ง TRAN_ID นี้ (2 ครั้ง)' })).toBeInTheDocument()
    const hist = within(dialog).getByRole('list', { name: /ผล REP ทุกครั้งของ TRAN_ID นี้/ })
    expect(within(hist).getAllByRole('listitem')).toHaveLength(2)
    expect(within(hist).getByText('ผลล่าสุด')).toBeInTheDocument()
    expect(within(hist).getByText('ส่งใหม่แล้ว')).toBeInTheDocument()
    await userEvent.click(within(dialog).getAllByRole('button', { name: 'ปิด' }).at(-1)!)
    await userEvent.click(screen.getByRole('button', { name: 'แก้แล้วส่งใหม่' }))
    expect(await screen.findByText(/ส่งใหม่ได้ REP 690900700/)).toBeInTheDocument()
    expect(seenUrls.some((u) => u.includes('p=rep_cases') && u.includes('v=resolved'))).toBe(true)
  })

  it('รายการเคส: แสดงเคสจาก HOSxP พร้อมสถานะ REP และเปิดรายละเอียด (ค่าใช้จ่ายรายหมวด + ผล REP)', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/cases')
    expect(await screen.findByRole('heading', { name: 'รายการเคส', level: 1 })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'ดูรายละเอียดเคส VN 691118000111' })).toBeInTheDocument()
    expect(screen.getAllByText('ยังไม่มีผล REP').length).toBeGreaterThan(0)
    expect(screen.getByText(/รหัสโรคหรือหัตถการไม่สัมพันธ์/)).toBeInTheDocument()
    // เจ้าหน้าที่ (staff) ดึงจาก HOSxP ไม่ได้ → ไม่มีปุ่ม
    expect(screen.queryByRole('button', { name: 'ดึงช่วงวันที่ที่เลือก' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'ดูรายละเอียดเคส VN 691118000222' }))
    const dialog = await screen.findByRole('dialog', { name: 'เคส VN 691118000222' })
    expect(await within(dialog).findByText('ค่ายา')).toBeInTheDocument()
    expect(within(dialog).getByText(/วิธีแก้: ตรวจสอบการให้รหัสโรค/)).toBeInTheDocument()
    // รายละเอียดเคส: กองทุนที่ส่งเบิกได้พร้อมเหตุผล และหมายเหตุว่าเป็นการวิเคราะห์เบื้องต้น
    expect(within(dialog).getByText('PP · ฝากครรภ์ (ANC)')).toBeInTheDocument()
    expect(within(dialog).getByText(/รหัสโรค Z321 ตรงรายการ PP ข้อ 2/)).toBeInTheDocument()
    // บอกว่าผล REP ชนด้วยกติกาข้อไหน
    expect(within(dialog).getByText('เลข VN + HN ตรงกัน')).toBeInTheDocument()
    // ผลเดิมที่แก้แล้วส่งใหม่: แยกเป็นประวัติ ไม่ปนกับผลปัจจุบัน
    expect(within(dialog).getByRole('heading', { name: 'ผล REP' })).toBeInTheDocument()
    expect(within(dialog).getByRole('heading', { name: 'ผลเดิมที่แก้แล้วส่งใหม่ (1)' })).toBeInTheDocument()
    expect(within(dialog).getByText(/ส่งใหม่ได้ REP 690900679/)).toBeInTheDocument()
    expect(within(dialog).getByText(/ไม่ใช่ผลตัดสินของ สปสช\./)).toBeInTheDocument()
    expect(calls).not.toContain('sync_run')
    // เห็นชื่อ-สกุล + เลขบัตร (จัดรูปแบบ) + แยกยอดเบิกสิทธิ/จ่ายเอง
    expect(screen.getAllByText('นายสมชาย ทดสอบ').length).toBeGreaterThan(0)
    // เลขบัตรแสดงแบบปิดบัง — ยังไม่เห็นเลขเต็มจนกว่าจะกด "ดู" ทีละราย
    expect(screen.queryByText(/1-1001-00100-10-1/)).not.toBeInTheDocument()
    expect(screen.getByText(/1-XXXX-XXXXX-10-1/)).toBeInTheDocument()
    expect(calls).not.toContain('case_cid')
    await userEvent.click(screen.getAllByRole('button', { name: 'ดูเลขบัตรเต็ม' })[0])
    expect(await screen.findByText(/1-1001-00100-10-1/)).toBeInTheDocument()
    expect(calls.filter((c) => c === 'case_cid')).toHaveLength(1)
    // เฉพาะรายที่กดดูเท่านั้น: รายที่สองยังปิดบังอยู่
    expect(screen.getAllByText(/1-XXXX-XXXXX-10-2/).length).toBeGreaterThan(0)
    // กดซ่อน → กลับเป็นแบบปิดบัง
    await userEvent.click(screen.getByRole('button', { name: 'ซ่อนเลขบัตร' }))
    expect(screen.queryByText(/1-1001-00100-10-1/)).not.toBeInTheDocument()
    // ตัวแบ่งหน้าบอกช่วงที่แสดง
    expect(screen.getByText('แสดง 1–2 จาก 2 รายการ')).toBeInTheDocument()
    expect(screen.getByText('เบิกได้ 100.00')).toBeInTheDocument()
    // คอลัมน์กองทุน: ผู้ป่วยอยู่กลุ่ม UC บัตรทอง
    expect(screen.getByRole('columnheader', { name: 'สิทธิการรักษา' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'กองทุน' })).not.toBeInTheDocument()
    expect(screen.getAllByText('UC บัตรทอง').length).toBeGreaterThan(0)
    // คอลัมน์ "กองทุนที่ส่งเบิกได้": รายที่ 1 มีป้ายตรวจเพิ่ม (พร้อมเหตุผลใน tooltip) · รายที่ 2 ไม่พบกองทุนเฉพาะ
    expect(screen.getByRole('columnheader', { name: 'กองทุนที่ส่งเบิกได้' })).toBeInTheDocument()
    expect(screen.getByText('OP Anywhere (30 บาทรักษาทุกที่)').closest('li')).toHaveAttribute('title', expect.stringContaining('Authen Code'))
    expect(screen.getAllByText('ตรวจเพิ่ม').length).toBeGreaterThan(0)
    expect(screen.getByText('ไม่พบกองทุนเฉพาะ')).toBeInTheDocument()
  })

  it('รายการเคส: เปิดหน้าแล้วดึงของวันนี้อัตโนมัติ (เจ้าหน้าที่ทำได้) และปุ่ม "ดึงวันนี้ใหม่" ส่ง force', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/cases')
    await waitFor(() => expect(calls).toContain('sync_today'))
    expect(screen.queryByText(/พบ 30 visit/)).not.toBeInTheDocument()
    expect(calls.filter((c) => c === 'sync_today')).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'ดึงวันนี้ใหม่' }))
    await waitFor(() => expect(calls.filter((c) => c === 'sync_today')).toHaveLength(2))
  })

  it('รายการเคส: ตัวกรองกลุ่มสิทธิแสดงเฉพาะกลุ่มที่ติดตาม และส่ง scheme ไปที่ API', async () => {
    setToken('tok')
    const calls = mockBackend('staff')
    renderAt('/cases')
    const sel = await screen.findByLabelText('สิทธิการรักษา (กลุ่มสิทธิ)')
    expect(await within(sel).findByRole('option', { name: /UC บัตรทอง · UCS \(2\)/ })).toBeInTheDocument()
    expect(within(sel).queryByRole('option', { name: /SSS/ })).not.toBeInTheDocument()
    const before = calls.filter((c) => c === 'cases').length
    await userEvent.selectOptions(sel, 'UCS')
    await waitFor(() => expect(calls.filter((c) => c === 'cases').length).toBeGreaterThan(before))
  })

  it('รายการเคส: ผู้ชมพิมพ์ URL ตรงๆ → เด้งกลับหน้าแรก ไม่ยิง API cases', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/cases')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('cases')
  })

  it('รายการเคส: หัวหน้างานกด "ดึงช่วงวันที่ที่เลือก" แล้วเรียก sync_run (ไม่โชว์ข้อความสรุปการดึง)', async () => {
    setToken('tok')
    const calls = mockBackend('lead')
    renderAt('/cases')
    await userEvent.click(await screen.findByRole('button', { name: 'ดึงช่วงวันที่ที่เลือก' }))
    await waitFor(() => expect(calls).toContain('sync_run'))
    // ไม่มีข้อความสรุปผลการดึง และไม่มีกล่องอธิบายหัวหน้า
    expect(screen.queryByText(/พบ 120 visit/)).not.toBeInTheDocument()
    expect(screen.queryByText(/อ่านสดจาก HOSxP ตอนแสดงผล/)).not.toBeInTheDocument()
  })

  it('รายการเคส: ดึงช่วง 14 วัน → แบ่งส่งทีละ 3 วัน 5 คำขอ ต่อกันพอดี และไม่โชว์สรุป', async () => {
    setToken('tok')
    const calls = mockBackend('lead')
    renderAt('/cases')
    await userEvent.click(await screen.findByRole('button', { name: '14 วัน' }))
    const before = calls.filter((c) => c === 'sync_run').length
    syncBodies.length = 0
    await userEvent.click(screen.getByRole('button', { name: 'ดึงช่วงวันที่ที่เลือก' }))
    await waitFor(() => expect(syncBodies.length).toBe(5), { timeout: 5000 })
    expect(calls.filter((c) => c === 'sync_run').length - before).toBe(5)
    const days = (b: { from: string; to: string }) => Math.round((Date.parse(b.to) - Date.parse(b.from)) / 86400000) + 1
    expect(syncBodies.map(days)).toEqual([3, 3, 3, 3, 2])
    for (let i = 1; i < syncBodies.length; i++) {
      expect(Date.parse(syncBodies[i].from) - Date.parse(syncBodies[i - 1].to)).toBe(86400000)
    }
    expect(syncBodies[4].to).toBe(todayYmdStr())
    expect(screen.queryByText(/พบ 120 visit/)).not.toBeInTheDocument()
    expect(screen.queryByText(/ยังไม่ได้ดึง เพราะมีรอบอื่น/)).not.toBeInTheDocument()
  })

  it('splitRange: แบ่งช่วงวันที่ทีละ n วัน เรียงเก่า→ใหม่ ไม่ซ้ำไม่ขาด', () => {
    expect(splitRange('2026-12-01', '2026-12-01', 3)).toEqual([{ from: '2026-12-01', to: '2026-12-01' }])
    expect(splitRange('2026-11-29', '2026-12-04', 3)).toEqual([
      { from: '2026-11-29', to: '2026-12-01' },
      { from: '2026-12-02', to: '2026-12-04' },
    ])
    expect(splitRange('2026-12-01', '2026-12-07', 3).map((x) => x.to)).toEqual(['2026-12-03', '2026-12-06', '2026-12-07'])
    expect(splitRange('2026-12-05', '2026-12-01', 3)).toEqual([])
  })

  it('รายการเคส: เลือกช่วงเกิน 31 วัน → ปุ่มดึงถูกล็อกพร้อมคำอธิบาย แต่ยังดูรายการได้', async () => {
    setToken('tok')
    mockBackend('lead')
    renderAt('/cases')
    // เลือกวันเริ่ม = 40 วันก่อนวันนี้ จากปฏิทินภาษาไทย (พ.ศ.)
    const target = addDays(todayYmd(), -40)
    await userEvent.click(await screen.findByRole('button', { name: /ตั้งแต่วันที่/ }))
    await userEvent.selectOptions(screen.getByLabelText('เดือน'), MONTHS_FULL[target.m - 1])
    await userEvent.selectOptions(screen.getByLabelText('ปี พ.ศ.'), String(target.y))
    await userEvent.click(screen.getByRole('button', { name: formatThaiLong(target) }))
    expect(screen.getByRole('button', { name: 'ดึงช่วงวันที่ที่เลือก' })).toBeDisabled()
    expect(screen.getByText(/ดึงจาก HOSxP ได้ครั้งละไม่เกิน 31 วัน/)).toBeInTheDocument()
  })

  it('ตั้งค่ารายการพิเศษ (ADP): แสดงรายการพร้อมชื่อใน HOSxP, เตือนรหัสที่ไม่พบ, ตรวจชื่อแล้วเพิ่มได้', async () => {
    setToken('tok')
    const calls = mockBackend('admin')
    renderAt('/adp-items')
    expect(await screen.findByRole('heading', { name: 'รายการพิเศษ (ADP)', level: 1 })).toBeInTheDocument()
    expect(await screen.findByText('รับยาที่บ้าน (HMD)')).toBeInTheDocument()
    expect(screen.getByText('ไม่พบรหัสนี้ใน HOSxP')).toBeInTheDocument()
    expect(screen.getByText('ปิดใช้')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /เพิ่มรายการ/ }))
    const dialog = await screen.findByRole('dialog', { name: 'เพิ่มรายการพิเศษ' })
    await userEvent.selectOptions(within(dialog).getByLabelText('กลุ่มรายการ'), 'SPECC')
    await userEvent.type(within(dialog).getByLabelText(/รหัสรายการ/), '3034580')
    await userEvent.click(within(dialog).getByRole('button', { name: 'ตรวจชื่อใน HOSxP' }))
    expect(await within(dialog).findByText(/พบ: SPECC ค่าบริการเก็บสิ่งส่งตรวจ/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'บันทึก' }))
    await waitFor(() => expect(calls).toContain('adp_item_save'))
  })

  it('จัดการผู้ใช้: ค้นรายชื่อจาก HOSxP แล้วกดเพิ่ม → ฟอร์มกรอกชื่อไว้ให้ · คนที่อยู่ในระบบแล้วไม่มีปุ่มเพิ่ม · คนที่ปิดใน HOSxP กดเพิ่มไม่ได้', async () => {
    setToken('tok')
    const calls = mockBackend('admin')
    renderAt('/users')
    const box = await screen.findByRole('searchbox', { name: /ชื่อผู้ใช้หรือชื่อ-สกุล/ })
    expect(screen.getByRole('button', { name: 'ค้นหา' })).toBeDisabled()
    await userEvent.type(box, 'พยา')
    await userEvent.click(screen.getByRole('button', { name: 'ค้นหา' }))
    const result = await screen.findByRole('table', { name: 'ผลการค้นหาใน HOSxP' })
    expect(calls).toContain('his_users')
    expect(within(result).getByText('somchai.p')).toBeInTheDocument()
    expect(within(result).getByText(/อยู่ในระบบแล้ว · เจ้าหน้าที่/)).toBeInTheDocument()
    expect(within(result).queryByRole('button', { name: /เพิ่ม พยาบาล หนึ่ง/ })).not.toBeInTheDocument()
    expect(within(result).getByRole('button', { name: /เพิ่ม เก่า พยาบาล/ })).toBeDisabled()
    await userEvent.click(within(result).getByRole('button', { name: 'เพิ่ม นายสมชาย พยาบาล เข้าระบบ' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByLabelText(/ชื่อผู้ใช้ \(ตรงกับ HOSxP\)/)).toHaveValue('somchai.p')
    expect(within(dialog).getByLabelText('ชื่อ-สกุล')).toHaveValue('นายสมชาย พยาบาล')
  })

  it('จัดการผู้ใช้: แอดมินที่ไม่ได้รับมอบหมายพิมพ์ URL ตรงๆ → เด้งกลับหน้าแรก ไม่ยิง API และไม่เห็นเมนู', async () => {
    setToken('tok')
    notManager = true
    const calls = mockBackend('admin')
    renderAt('/users')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('users')
    expect(calls).not.toContain('his_users')
    expect(screen.queryByRole('link', { name: /ผู้ใช้งาน/ })).not.toBeInTheDocument()
  })

  it('เคสที่ยังไม่มีผล REP: ผู้ใช้ทุกบทบาทเห็นยอดรวม กำหนดส่ง วันที่ยังไม่ได้ดึง — viewer ไม่มีลิงก์เปิดรายการเคส', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/unsent')
    expect(await screen.findByRole('heading', { name: 'เคสที่ยังไม่มีผล REP', level: 1 })).toBeInTheDocument()
    const overview = await screen.findByRole('region', { name: 'ภาพรวม' })
    expect(within(overview).getByText('210,000.00')).toBeInTheDocument()
    expect(screen.getByText(/120 เคส · รับบริการก่อน 20 ส.ค. 2569/)).toBeInTheDocument()
    expect(screen.getByText('ปีงบ 2569').closest('p')).toHaveTextContent('ส่งได้ถึง 31 ธ.ค. 2569 (เหลือ 28 วัน)')
    expect(screen.getByText(/มี 12 วันจาก 444 วัน/)).toBeInTheDocument()
    expect(screen.getByText('75%')).toBeInTheDocument()
    expect(screen.getByRole('rowheader', { name: 'ยังไม่จัดกลุ่ม' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /ดูเคส/ })).not.toBeInTheDocument()
    expect(calls).toContain('unsent')
    expect(calls).not.toContain('cases')
  })

  it('เคสที่ยังไม่มีผล REP: เจ้าหน้าที่กด "ดูเคส" ของกลุ่มสิทธิ → หน้ารายการเคสกรองยังไม่มีผล + สิทธิ + ช่วงวันที่ให้ทันที', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/unsent')
    await userEvent.click(await screen.findByRole('link', { name: 'ดูเคส UC บัตรทอง ที่ยังไม่มีผล REP' }))
    expect(await screen.findByRole('heading', { name: 'รายการเคส', level: 1 })).toBeInTheDocument()
    await waitFor(() => {
      const u = seenUrls.map((x) => new URL(x, 'http://x')).find((x) => x.searchParams.get('p') === 'cases')
      expect(u?.searchParams.get('t')).toBe('pending')
      expect(u?.searchParams.get('scheme')).toBe('UCS')
      expect(u?.searchParams.get('from')).toBe('2025-09-16')
      expect(u?.searchParams.get('to')).toBe('2026-12-03')
    })
  })

  it('สรุปรายเดือนตามปีงบ: viewer เห็นกราฟ/ยอดรวม เลือกปีงบได้ และกดดูรายวันของเดือนได้', async () => {
    setToken('tok')
    mockBackend('viewer')
    renderAt('/monthly')
    expect(await screen.findByRole('heading', { name: 'สรุปรายเดือนตามปีงบ', level: 1 })).toBeInTheDocument()
    const overview = await screen.findByRole('region', { name: 'ภาพรวมปีงบ 2570' })
    expect(within(overview).getByText('2,100 ครั้ง')).toBeInTheDocument()
    expect(within(overview).getByText(/1,300 คน/)).toBeInTheDocument()
    expect(within(overview).getByText('900,000.00')).toBeInTheDocument()
    expect(within(overview).getByText('550,000.00')).toBeInTheDocument()
    // เตือนเดือนที่ข้อมูลไม่ครบ (พ.ย. มีข้อมูล 24/30 วัน) และผล REP ที่ยังชนไม่เจอ
    expect(screen.getByText(/พ\.ย\. \(มีข้อมูล 24\/30 วัน\)/)).toBeInTheDocument()
    expect(screen.getByText(/ยังจับคู่กับเคสไม่ได้/)).toBeInTheDocument()
    // กราฟมี legend 2 ชุด และชื่อกำกับ
    const money = screen.getByRole('region', { name: 'ยอดที่ควรเบิกเทียบกับที่ได้รับ' })
    expect(within(money).getByText(/ควรเบิก \(เรียกเก็บกับสิทธิ/)).toBeInTheDocument()
    expect(within(money).getByText('ได้รับชดเชยแล้ว (ตาม REP)')).toBeInTheDocument()
    expect(within(money).getByRole('button', { name: /ตุลาคม 2568/ })).toBeInTheDocument()
    // ตารางรายเดือน: 12 เดือน + แถวรวม
    const table = screen.getByRole('table', { name: /ผู้ใช้บริการและยอดเบิกรายเดือน ปีงบ 2570/ })
    expect(within(table).getByRole('rowheader', { name: 'รวมปีงบ 2570' })).toBeInTheDocument()
    // เลือกปีงบอื่น
    await userEvent.selectOptions(screen.getByLabelText('ปีงบประมาณ'), '2569')
    expect(await screen.findByRole('region', { name: 'ภาพรวมปีงบ 2569' })).toBeInTheDocument()
    let req = seenUrls.map((x) => new URL(x, 'http://x')).filter((x) => x.searchParams.get('p') === 'monthly').pop()
    expect(req?.searchParams.get('fy')).toBe('2569')
    // ดูรายวันของเดือน
    await userEvent.click(screen.getByRole('button', { name: 'ดูรายวัน ตุลาคม 2568' }))
    expect(await screen.findByRole('heading', { name: 'รายวัน ตุลาคม 2568' })).toBeInTheDocument()
    req = seenUrls.map((x) => new URL(x, 'http://x')).filter((x) => x.searchParams.get('p') === 'monthly').pop()
    expect(req?.searchParams.get('m')).toBe('2025-10')
    // กลับไปดูทั้งปีงบ
    await userEvent.click(screen.getByRole('button', { name: 'ดูทั้งปีงบ' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'รายวัน ตุลาคม 2568' })).not.toBeInTheDocument())
  })

  it('เคสที่ยังไม่มีผล REP: ปุ่มเปิดรายการเคสที่น่าจะหลุดการส่ง ตัดช่วงถึงวันล่าสุดที่มีใน REP', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/unsent')
    expect(await screen.findByRole('link', { name: 'เปิดรายการเคสที่น่าจะหลุดการส่ง' })).toHaveAttribute('href', '/cases?from=2025-09-16&to=2026-08-20&tab=pending')
  })

  it('ตรวจก่อนส่ง: เห็นสรุปรายกฎ เคสที่ต้องแก้พร้อมเหตุผล กรองเฉพาะกฎได้ และเปิดรายละเอียดเคสได้', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/pre-submit')
    expect(await screen.findByRole('heading', { name: 'ตรวจก่อนส่ง', level: 1 })).toBeInTheDocument()
    const overview = await screen.findByRole('region', { name: 'ภาพรวมผลตรวจ' })
    expect(within(overview).getByText(/ค้าง 4,321\.50 บาท/)).toBeInTheDocument()
    expect(within(overview).queryByText(/ย้อนเทียบ/)).not.toBeInTheDocument()
    const list = screen.getByRole('table', { name: 'เคสที่ไม่ผ่านกฎตรวจก่อนส่ง' })
    expect(within(list).getByText('ยังไม่มีรหัสโรคหลัก')).toBeInTheDocument()
    expect(within(list).getByText(/ยังไม่มี Authen Code/)).toBeInTheDocument()
    let req = seenUrls.map((x) => new URL(x, 'http://x')).filter((x) => x.searchParams.get('p') === 'pre_audit').pop()
    expect(req?.searchParams.get('t')).toBe('pending')
    // ค่าเริ่มต้นซ่อนกฎที่ผ่านหมด (ไม่มีเคส) · กด "แสดงทุกกฎ" แล้วเห็น แต่กฎที่ไม่มีเคสไม่มีปุ่มกรอง
    let rules = screen.getByRole('table', { name: 'จำนวนเคสที่ไม่ผ่านแต่ละกฎ' })
    expect(within(rules).queryByRole('rowheader', { name: /PA04/ })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^แสดงทุกกฎ/ }))
    rules = screen.getByRole('table', { name: 'จำนวนเคสที่ไม่ผ่านแต่ละกฎ' })
    expect(within(within(rules).getByRole('rowheader', { name: /PA04/ }).closest('tr') as HTMLElement).queryByRole('button')).not.toBeInTheDocument()
    await userEvent.click(within(within(rules).getByRole('rowheader', { name: /PA03/ }).closest('tr') as HTMLElement).getByRole('button', { name: 'ดูเฉพาะกฎนี้' }))
    expect(await screen.findByRole('heading', { name: /^เคสที่ไม่ผ่าน PA03/ })).toBeInTheDocument()
    req = seenUrls.map((x) => new URL(x, 'http://x')).filter((x) => x.searchParams.get('p') === 'pre_audit').pop()
    expect(req?.searchParams.get('rule')).toBe('PA03')
    await userEvent.click(screen.getByRole('button', { name: 'เปิดเคส VN 691201000021' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('PA03 ห้ามส่ง')).toBeInTheDocument()
    expect(within(dialog).getByText(/เสี่ยงติด C 349/)).toBeInTheDocument()
  })

  it('ตรวจก่อนส่ง: ชุดควรตรวจ (WARN) แยกป้ายจากห้ามส่ง และกรองแท็บ "ควรตรวจ" ได้', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/pre-submit')
    const overview = await screen.findByRole('region', { name: 'ภาพรวมผลตรวจ' })
    expect(within(overview).getByText('ควรตรวจก่อนส่ง')).toBeInTheDocument()
    expect(within(overview).getByText(/ยอด 1,500\.00 บาท/)).toBeInTheDocument()
    const rules = screen.getByRole('table', { name: 'จำนวนเคสที่ไม่ผ่านแต่ละกฎ' })
    const pa11 = within(rules).getByRole('rowheader', { name: /PA11/ }).closest('tr') as HTMLElement
    expect(within(pa11).getByText('ควรตรวจ')).toHaveClass('badge--warn')
    let list = screen.getByRole('table', { name: 'เคสที่ไม่ผ่านกฎตรวจก่อนส่ง' })
    expect(within(list).getByText('PA11 ควรตรวจ')).toHaveClass('badge--warn')
    expect(within(list).getByText('PA03 ห้ามส่ง')).toHaveClass('badge--danger')
    await userEvent.click(screen.getByRole('button', { name: /^ควรตรวจ \(ส่งได้\)/ }))
    await waitFor(() => {
      const req = seenUrls.map((x) => new URL(x, 'http://x')).filter((x) => x.searchParams.get('p') === 'pre_audit').pop()
      expect(req?.searchParams.get('lv')).toBe('warn')
    })
    list = await screen.findByRole('table', { name: 'เคสที่ไม่ผ่านกฎตรวจก่อนส่ง' })
    await waitFor(() => expect(within(list).queryByText('PA03 ห้ามส่ง')).not.toBeInTheDocument())
    expect(within(list).getByText(/ใช้กับเพศชายเท่านั้น/)).toBeInTheDocument()
  })

  it('ตรวจก่อนส่ง: แท็บทุกเคสแสดงผลย้อนเทียบกับรหัส C ใน REP · เลือกช่วงเกิน 31 วันถูกเตือนและไม่ยิง API', async () => {
    setToken('tok')
    mockBackend('staff')
    renderAt('/pre-submit')
    await userEvent.click(await screen.findByRole('button', { name: /ทุกเคส \+ ย้อนเทียบผล REP/ }))
    const overview = await screen.findByRole('region', { name: 'ภาพรวมผลตรวจ' })
    expect(await within(overview).findByText('3/4')).toBeInTheDocument()
    expect(within(overview).getByText(/217 \(1\)/)).toBeInTheDocument()
    expect(within(overview).getByText(/ชุดห้ามส่งจับได้ 2/)).toBeInTheDocument()
    // คอลัมน์ "ตรงกับ C ใน REP" ต่อกฎ
    const rules = screen.getByRole('table', { name: 'จำนวนเคสที่ไม่ผ่านแต่ละกฎ' })
    expect(within(rules).getByRole('columnheader', { name: 'ตรงกับ C ใน REP' })).toBeInTheDocument()
  })

  it('ตรวจก่อนส่ง: ผู้ดูข้อมูล (viewer) พิมพ์ URL ตรงๆ → เด้งกลับหน้าแรก ไม่ยิง API', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/pre-submit')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('pre_audit')
  })

  it('ตั้งค่ารายการพิเศษ (ADP): ผู้ดูข้อมูล (viewer) พิมพ์ URL ตรงๆ → เด้งกลับหน้าแรก ไม่ยิง API และไม่เห็นเมนู', async () => {
    setToken('tok')
    const calls = mockBackend('viewer')
    renderAt('/adp-items')
    expect(await screen.findByRole('heading', { name: 'VC-Insure', level: 1 })).toBeInTheDocument()
    expect(calls).not.toContain('adp_items')
    expect(screen.queryByRole('link', { name: /รายการพิเศษ \(ADP\)/ })).not.toBeInTheDocument()
  })

  it('รายการเคส: มีผล REP ที่ชนไม่เจอ → แถบบอกสาเหตุ (ยังไม่ได้ดึงวันที่ / สิทธิไม่ได้ติดตาม / ไม่พบ vn / HN ไม่ตรง) และดึงให้ทีละรอบจนครบ', async () => {
    setToken('tok')
    const calls = mockBackend('staff', 'his', matchStatusPending)
    renderAt('/cases')
    const banner = await screen.findByRole('region', { name: 'ผล REP ที่ยังไม่ได้ชนกับเคส' })
    expect(banner).toHaveTextContent('407 จาก 407 รายการ')
    expect(banner).toHaveTextContent(/ยังไม่ได้ดึงเคสของวันที่ 3 ส\.ค\. 2569, 19 ส\.ค\. 2569, 20 ส\.ค\. 2569/)
    expect(banner).toHaveTextContent(/สิทธิ C9/)
    expect(banner).toHaveTextContent(/ยังไม่ได้ตั้ง "ติดตามเบิก"/)
    expect(banner).toHaveTextContent('ไม่พบเลข vn ใน HOSxP 2 รายการ')
    expect(banner).toHaveTextContent('HN ไม่ตรงกับ HOSxP 1 รายการ')
    // เจ้าหน้าที่ (ไม่ใช่แอดมิน) ไม่มีลิงก์ไปตั้งค่าสิทธิ แต่ดึงเคสของวันที่ใน REP ได้
    expect(within(banner).queryByRole('link', { name: /ตั้งค่า › สิทธิการรักษา/ })).not.toBeInTheDocument()
    await userEvent.click(within(banner).getByRole('button', { name: 'ดึงเคสของวันที่ใน REP แล้วชน' }))
    await waitFor(() => expect(calls.filter((c) => c === 'sync_for_rep').length).toBe(2))
  })

  it('แถบเตือนเลขบัตร: ชนด้วย vn ได้แต่เลขบัตรไม่ตรงกัน (คีย์ CID_HASH_KEY ต่างกัน) → เตือนแม้ไม่มีผลค้าง · หัวหน้างานกด "จับคู่ใหม่" ได้', async () => {
    setToken('tok')
    const calls = mockBackend('lead', 'his', {
      ...matchStatusPending,
      unmatched: 0,
      dates: [],
      pttypes: [],
      not_in_hosxp: 0,
      hn_mismatch: 0,
      pid: { pairs: 407, equal: 0, differ: 407, results_no_pid: 0, cases_no_pid: 0, cases_all: 407, warn: true },
    })
    renderAt('/cases')
    const banner = await screen.findByRole('region', { name: 'ผล REP ที่ยังไม่ได้ชนกับเคส' })
    expect(banner).toHaveTextContent('ตรวจพบความผิดปกติของการจับคู่ด้วยเลขบัตร')
    expect(banner).toHaveTextContent('407 จาก 407 คู่')
    expect(banner).toHaveTextContent('CID_HASH_KEY')
    // ไม่มีผลค้าง → ไม่มีปุ่มดึงเคส แต่หัวหน้างานจับคู่ใหม่ได้
    expect(within(banner).queryByRole('button', { name: 'ดึงเคสของวันที่ใน REP แล้วชน' })).not.toBeInTheDocument()
    await userEvent.click(within(banner).getByRole('button', { name: 'จับคู่ใหม่' }))
    await waitFor(() => expect(calls).toContain('match_run'))
  })

  it('แถบเตือนเลขบัตร: เคสที่ดึงมาไม่มีแฮชเลขบัตรเลย → บอกให้ตรวจ CID_ENC_KEY/CID_HASH_KEY · เจ้าหน้าที่ไม่เห็นปุ่มจับคู่ใหม่', async () => {
    setToken('tok')
    mockBackend('staff', 'his', {
      ...matchStatusPending,
      unmatched: 0,
      dates: [],
      pttypes: [],
      not_in_hosxp: 0,
      hn_mismatch: 0,
      pid: { pairs: 0, equal: 0, differ: 0, results_no_pid: 0, cases_no_pid: 50, cases_all: 50, warn: true },
    })
    renderAt('/cases')
    const banner = await screen.findByRole('region', { name: 'ผล REP ที่ยังไม่ได้ชนกับเคส' })
    expect(banner).toHaveTextContent('ไม่มีเลขบัตร (แฮช)')
    expect(banner).toHaveTextContent('CID_ENC_KEY')
    expect(within(banner).queryByRole('button', { name: 'จับคู่ใหม่' })).not.toBeInTheDocument()
  })

  it('แถบผล REP ที่ชนไม่เจอ: แอดมินเห็นลิงก์ไปตั้งสิทธิ · ไม่มีผลค้าง = ไม่แสดงแถบ', async () => {
    setToken('tok')
    mockBackend('admin', 'his', matchStatusPending)
    const first = renderAt('/rep-upload')
    const banner = await screen.findByRole('region', { name: 'ผล REP ที่ยังไม่ได้ชนกับเคส' })
    expect(within(banner).getByRole('link', { name: /ตั้งค่า › สิทธิการรักษา/ })).toBeInTheDocument()
    first.unmount()
    vi.unstubAllGlobals()
    mockBackend('staff')
    renderAt('/rep-upload')
    expect(await screen.findByRole('heading', { name: 'อัปโหลดไฟล์ REP', level: 1 })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'ผล REP ที่ยังไม่ได้ชนกับเคส' })).not.toBeInTheDocument()
  })

  it('หน้าสิทธิการรักษา: หลังบ้านรุ่นเก่า (ไม่ส่ง total) ก็แบ่งหน้าและเรียงตามรหัสที่หน้าบ้านได้', async () => {
    setToken('tok')
    mockBackend('admin')
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>
    // 120 สิทธิ เรียงสลับ ไม่มี total
    const many = Array.from({ length: 120 }, (_, i) => ({ ...pttypeRows[1], pttype: String(120 - i).padStart(3, '0'), his_name: `สิทธิ ${120 - i}` }))
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if ((new URL(url, 'http://x').searchParams.get('p') ?? '') === 'pttype_map') {
        return { ok: true, status: 200, json: async () => ({ success: true, data: { items: many, counts: { unmapped: 120, guess: 0, confirmed: 0, tracked: 0, last_sync: null, hidden_inactive: 0 } } }) }
      }
      return base(url, init)
    }))
    renderAt('/schemes')
    expect(await screen.findByText(/หน้า 1 \/ 3 · ทั้งหมด 120 สิทธิ/)).toBeInTheDocument()
    const first = (await screen.findAllByRole('button', { name: /^จับคู่สิทธิ / }))[0]
    expect(first).toHaveAccessibleName(/จับคู่สิทธิ 001 /)
    expect(screen.getAllByRole('button', { name: /^จับคู่สิทธิ / })).toHaveLength(50)
    await userEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    expect(await screen.findByText(/หน้า 2 \/ 3/)).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /^จับคู่สิทธิ / })[0]).toHaveAccessibleName(/จับคู่สิทธิ 051 /)
  })

  it('หน้าสิทธิการรักษา: ตัวกรอง "สิทธิในระบบนี้" ส่งรหัสสิทธิไปที่ API และกลับไปหน้าแรก', async () => {
    setToken('tok')
    mockBackend('admin')
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>
    const seen: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const sp = new URL(url, 'http://x').searchParams
      if (sp.get('p') === 'pttype_map') seen.push(sp.get('scheme') ?? '')
      return base(url, init)
    }))
    renderAt('/schemes')
    const select = await screen.findByLabelText('กรองตามสิทธิในระบบนี้')
    await screen.findByText('UC บัตรทอง')
    await userEvent.selectOptions(select, 'SSS')
    await waitFor(() => expect(seen).toContain('SSS'))
    await userEvent.selectOptions(select, '-')
    await waitFor(() => expect(seen).toContain('-'))
    expect(seen[0]).toBe('')
  })

  it('หน้าสิทธิการรักษา: แท็บ "ยกเลิกใช้" ส่ง group=inactive และแสดงจำนวน', async () => {
    setToken('tok')
    mockBackend('admin')
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>
    const seen: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const sp = new URL(url, 'http://x').searchParams
      if (sp.get('p') === 'pttype_map') seen.push(`${sp.get('t')}|${sp.get('group') ?? ''}`)
      if (sp.get('p') === 'pttype_map') {
        return { ok: true, status: 200, json: async () => ({ success: true, data: { items: pttypeRows, total: 2, counts: { unmapped: 1, guess: 1, confirmed: 0, tracked: 1, last_sync: null, hidden_inactive: 0, inactive: 305 } } }) }
      }
      return base(url, init)
    }))
    renderAt('/schemes')
    await screen.findByText('UC บัตรทอง')
    const tab = await screen.findByRole('button', { name: /ยกเลิกใช้/ })
    expect(tab).toHaveTextContent('305')
    await userEvent.click(tab)
    await waitFor(() => expect(seen).toContain('all|inactive'))
    expect(screen.getByLabelText(/ซ่อนสิทธิที่เลิกใช้/)).toBeDisabled()
    expect(seen[0]).toBe('all|')
  })

  it('หน้าสิทธิการรักษา: ตั้งว่าสิทธิไหน "เลิกใช้" ได้ที่หน้าต่างจับคู่ (usage=inactive) และปิดการติดตามเบิก', async () => {
    setToken('tok')
    mockBackend('admin')
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<unknown>
    let body: Record<string, unknown> | null = null
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if ((new URL(url, 'http://x').searchParams.get('p') ?? '') === 'pttype_save') body = JSON.parse(String(init?.body))
      return base(url, init)
    }))
    renderAt('/schemes')
    await userEvent.click(await screen.findByRole('button', { name: /จับคู่สิทธิ 01 / }))
    const dialog = await screen.findByRole('dialog', { name: 'จับคู่สิทธิ 01' })
    const usage = within(dialog).getByLabelText('สถานะการใช้งานสิทธิ')
    expect(usage).toHaveValue('auto')
    await userEvent.selectOptions(usage, 'inactive')
    expect(within(dialog).getByLabelText(/ติดตามการเบิกของสิทธินี้/)).toBeDisabled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'บันทึกและยืนยัน' }))
    await waitFor(() => expect(body).not.toBeNull())
    expect(body).toMatchObject({ pttype: '01', usage: 'inactive', track: false })
  })

  it('หน้าเงื่อนไขรายกองทุน: ผู้ชมเปิดดูได้ กรองหมวดและค้นหารหัสกองทุน/รหัส C ได้', async () => {
    setToken('tok')
    mockBackend('viewer')
    renderAt('/fund-rules')
    expect(await screen.findByRole('heading', { name: 'เงื่อนไขการเบิกรายกองทุน (UC)', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('30 บาทรักษาทุกที่ (OP Anywhere)')).toBeInTheDocument()
    expect(screen.getByText(/คัดกรองมะเร็งปากมดลูก/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('ค้นหากองทุน รหัสโรค หรือรหัส C'), 'C512')
    expect(screen.getByText(/ผู้ป่วยนอกอุบัติเหตุ \/ ฉุกเฉิน/)).toBeInTheDocument()
    expect(screen.queryByText('ค่าจัดส่งยาถึงบ้าน (Home Delivery)')).not.toBeInTheDocument()
  })
})

