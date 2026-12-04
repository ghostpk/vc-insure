/** ปี พ.ศ. ปัจจุบัน คำนวณจากวันที่ของเครื่อง (ห้ามฝังเลขปีในโค้ด) */
export function currentYearBE(now: Date = new Date()): number {
  return now.getFullYear() + 543
}

/** '2026-11-18 22:12:16' (เวลาจากฐานข้อมูล) → '18 พ.ย. 2569 22:12' */
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value)
  if (!m) return value
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${Number(m[1]) + 543} ${m[4]}:${m[5]}`
}

/** จำนวนวันที่เหลือถึงวันสุดท้ายของการส่งเบิกปีงบ 2569 (31 ธ.ค. 2569) — 0 ถ้าเลยแล้ว */
export function daysUntil(target: Date, now: Date = new Date()): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.max(0, Math.ceil((target.getTime() - today.getTime()) / 86_400_000))
}

/** 308045.8 → '308,045.80' (บาท, 2 ตำแหน่งเสมอ เพราะยอดเบิกต้องเทียบกันได้ถึงสตางค์) */
export function formatBaht(value: number | null | undefined): string {
  return (value ?? 0).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** '2026-09-29' → '29 ก.ย. 2569' */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  if (!m) return value
  const months = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.']
  return `${Number(m[3])} ${months[Number(m[2]) - 1]} ${Number(m[1]) + 543}`
}


/** '2026-11-18 09:30:05' → '09:30' (เวลารับบริการ) */
export function formatTime(value: string | null | undefined): string {
  if (!value) return '—'
  const m = /[ T](\d{2}):(\d{2})/.exec(value)
  return m ? `${m[1]}:${m[2]}` : '—'
}

/** '1100100100101' → '1-1001-00100-10-1' (ไม่ใช่ 13 หลัก = แสดงตามเดิม) */
export function formatCid(value: string | null | undefined): string {
  const v = (value ?? '').replace(/\D/g, '')
  if (v.length !== 13) return value ?? ''
  return `${v[0]}-${v.slice(1, 5)}-${v.slice(5, 10)}-${v.slice(10, 12)}-${v[12]}`
}
