import { describe, expect, it } from 'vitest'
import { isExpired, readTokenTimes } from '@/lib/session'

/** สร้าง JWT หลอก (ไม่ต้องมีลายเซ็น — หน้าบ้านอ่านแค่ exp) */
function fakeToken(payload: object): string {
  const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${b64({ alg: 'HS512', typ: 'JWT' })}.${b64(payload)}.sig`
}

describe('session token', () => {
  it('อ่านเวลาหมดอายุจาก exp', () => {
    expect(readTokenTimes(fakeToken({ exp: 1_800_000_000 }))?.expiresAt).toBe(1_800_000_000_000)
  })

  it('หมดอายุเมื่อถึงเวลา exp พอดีหรือเลยไป ยังไม่ถึง = ยังใช้ได้', () => {
    const t = fakeToken({ exp: 1000 })
    expect(isExpired(t, 999_999)).toBe(false)
    expect(isExpired(t, 1_000_000)).toBe(true)
    expect(isExpired(t, 2_000_000)).toBe(true)
  })

  it('token อ่านไม่ได้/ไม่มี → ไม่ตัดสินเอง (ให้เซิร์ฟเวอร์ตอบ)', () => {
    expect(isExpired(null)).toBe(false)
    expect(isExpired('garbage')).toBe(false)
    expect(readTokenTimes('a.b.c')).toBeNull()
  })
})
