/**
 * ตัวช่วยวันที่แบบไทย (ปี พ.ศ.) — ใช้กับปฏิทินเลือกวันที่ (components/ThaiDatePicker.tsx)
 * ค่าที่ส่งเข้า-ออกเป็น 'YYYY-MM-DD' (ปี ค.ศ.) เสมอ เพื่อส่งให้ back-end ตรงๆ · แสดงผลเป็น พ.ศ.
 * คำนวณด้วยเลขปี/เดือน/วันโดยตรง ไม่แปลงผ่านเขตเวลา (กันวันเลื่อน)
 */

export const MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม']
export const MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
/** อาทิตย์ = 0 */
export const WEEKDAYS_SHORT = ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']
export const WEEKDAYS_FULL = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์']

export interface Ymd {
  y: number
  m: number // 1–12
  d: number
}

const pad = (n: number) => String(n).padStart(2, '0')

export function toYmdString({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`
}

/** 'YYYY-MM-DD' → วันที่ที่มีอยู่จริง (ไม่งั้น null เช่น 2026-02-30) */
export function parseYmd(value: string | null | undefined): Ymd | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '')
  if (!m) return null
  const out = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }
  const dt = new Date(out.y, out.m - 1, out.d)
  return dt.getFullYear() === out.y && dt.getMonth() === out.m - 1 && dt.getDate() === out.d ? out : null
}

export function todayYmd(now: Date = new Date()): Ymd {
  return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() }
}

export function daysInMonth(y: number, m: number): number {
  return new Date(y, m, 0).getDate()
}

/** วันในสัปดาห์ของวันที่ (อาทิตย์ = 0) */
export function weekdayOf({ y, m, d }: Ymd): number {
  return new Date(y, m - 1, d).getDay()
}

export function addDays(v: Ymd, n: number): Ymd {
  const dt = new Date(v.y, v.m - 1, v.d + n)
  return { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() }
}

/** เลื่อนเดือน (วันที่เกินจำนวนวันของเดือนปลายทางจะถอยมาวันสุดท้ายของเดือน) */
export function addMonths(v: Ymd, n: number): Ymd {
  const total = v.y * 12 + (v.m - 1) + n
  const y = Math.floor(total / 12)
  const m = (total % 12) + 1
  return { y, m, d: Math.min(v.d, daysInMonth(y, m)) }
}

export function compareYmd(a: Ymd, b: Ymd): number {
  return a.y !== b.y ? a.y - b.y : a.m !== b.m ? a.m - b.m : a.d - b.d
}

export const toBE = (y: number) => y + 543

/** 'YYYY-MM-DD' → '19 พ.ย. 2569' (ว่าง/ผิดรูปแบบ = '') */
export function formatThaiShort(value: string | null | undefined): string {
  const v = parseYmd(value)
  return v ? `${v.d} ${MONTHS_SHORT[v.m - 1]} ${toBE(v.y)}` : ''
}

/** วันที่แบบเต็มสำหรับอ่านออกเสียง: 'พฤหัสบดี 19 พฤศจิกายน 2569' */
export function formatThaiLong(v: Ymd): string {
  return `${WEEKDAYS_FULL[weekdayOf(v)]} ${v.d} ${MONTHS_FULL[v.m - 1]} ${toBE(v.y)}`
}
