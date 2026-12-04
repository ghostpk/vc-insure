import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, getToken, setSessionExpiredHandler, setToken } from '@/lib/api'

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('api client', () => {
  beforeEach(() => localStorage.clear())
  afterEach(() => {
    vi.unstubAllGlobals()
    setSessionExpiredHandler(null)
  })

  it('คืน data เมื่อสำเร็จ และแนบ Bearer token + action ใน query', async () => {
    setToken('abc')
    const fetchMock = mockFetch(200, { success: true, data: { hello: 'world' } })
    await expect(api.get('me', { q: 'ก' })).resolves.toEqual({ hello: 'world' })
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain('index.php?p=me')
    expect(String(url)).toContain('q=%E0%B8%81')
    expect(init.headers.Authorization).toBe('Bearer abc')
  })

  it('success:false → ApiError พร้อมข้อความจากเซิร์ฟเวอร์', async () => {
    mockFetch(200, { success: false, message: 'ข้อความไทย' })
    await expect(api.get('x')).rejects.toMatchObject({ message: 'ข้อความไทย' })
  })

  it('401 ที่เป็น token หมดอายุ → เรียก handler ให้ล้าง session', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    mockFetch(401, { success: false, code: 'token_expired', message: 'หมดอายุ' })
    await expect(api.get('me')).rejects.toBeInstanceOf(ApiError)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('เซิร์ฟเวอร์ส่ง token ใหม่มาใน X-Refresh-Token → แทนที่ token เดิม (ต่ออายุช่วงว่าง)', async () => {
    setToken('old')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'X-Refresh-Token': 'fresh-token' }),
        json: async () => ({ success: true, data: {} }),
      }),
    )
    await api.get('codes')
    expect(getToken()).toBe('fresh-token')
  })

  it('401 หมดอายุ → ส่งข้อความจากเซิร์ฟเวอร์ให้ handler (ไว้แสดงที่หน้าเข้าสู่ระบบ)', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    mockFetch(401, { success: false, code: 'token_expired', message: 'ไม่มีการใช้งานเกิน 60 นาที' })
    await expect(api.get('me')).rejects.toBeInstanceOf(ApiError)
    expect(handler).toHaveBeenCalledWith('ไม่มีการใช้งานเกิน 60 นาที')
  })

  it('401 ตอน login ผิด (ไม่มี code) → ไม่ล้าง session', async () => {
    const handler = vi.fn()
    setSessionExpiredHandler(handler)
    mockFetch(401, { success: false, message: 'รหัสผ่านไม่ถูกต้อง' })
    await expect(api.post('login', {})).rejects.toMatchObject({ status: 401 })
    expect(handler).not.toHaveBeenCalled()
  })

  it('ตอบไม่ใช่ JSON (เช่นหน้า error ของ proxy) → ข้อความกลางๆ ไม่โชว์ข้อความดิบ', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        json: async () => {
          throw new Error('<html>')
        },
      }),
    )
    await expect(api.get('x')).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining('<html>') })
  })

  it('ต่อเซิร์ฟเวอร์ไม่ได้ → status 0', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    await expect(api.get('x')).rejects.toMatchObject({ status: 0 })
  })

  it('setToken(null) ล้าง token', () => {
    setToken('t')
    expect(getToken()).toBe('t')
    setToken(null)
    expect(getToken()).toBeNull()
  })
})
