/**
 * อ่านเวลาหมดอายุของ token ฝั่งหน้าบ้าน (แค่ UX — ไม่ตรวจลายเซ็น เซิร์ฟเวอร์ตรวจเองทุก request)
 *
 * กติกาเซสชัน (ตั้งที่ back-end: SESSION_MAX_HOURS = 8 ชม., SESSION_IDLE_MINUTES = 60):
 *   - ใช้งานรวมสูงสุด 8 ชม. นับจากเข้าสู่ระบบ
 *   - ไม่มีการใช้งานเกิน 60 นาที = ตัดออก
 * เซิร์ฟเวอร์ออก token ใบใหม่ให้ทุก request (header X-Refresh-Token) โดย `exp` = min(ตอนนี้ + 60 นาที, เข้าสู่ระบบ + 8 ชม.)
 * หน้าบ้านจึงใช้ `exp` ตัวเดียวพอ ไม่ต้องฝังตัวเลขชั่วโมง/นาทีซ้ำ
 */
export interface TokenTimes {
  /** เวลาหมดอายุ (ms) */
  expiresAt: number
}

export function readTokenTimes(token: string | null): TokenTimes | null {
  if (!token) return null
  try {
    const part = token.split('.')[1]
    if (!part) return null
    const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='))
    const payload = JSON.parse(json) as { exp?: number }
    return typeof payload.exp === 'number' ? { expiresAt: payload.exp * 1000 } : null
  } catch {
    return null
  }
}

/** token หมดอายุแล้วหรือยัง (อ่านไม่ได้ = ไม่ตัดสิน ปล่อยให้เซิร์ฟเวอร์ตอบ) */
export function isExpired(token: string | null, now = Date.now()): boolean {
  const t = readTokenTimes(token)
  return t !== null && now >= t.expiresAt
}
