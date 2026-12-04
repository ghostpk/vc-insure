import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, getToken, setSessionExpiredHandler, setToken, type LoginResult, type SessionUser } from '@/lib/api'
import { isExpired } from '@/lib/session'

interface AuthState {
  /** undefined = ยังตรวจ token อยู่ · null = ไม่ได้ล็อกอิน */
  user: SessionUser | null | undefined
  /** ข้อความบอกเหตุที่ถูกออกจากระบบ (หมดเวลา/ครบ 8 ชม./เซสชันสิ้นสุด) แสดงที่หน้าเข้าสู่ระบบ */
  notice: string
  login: (username: string, password: string) => Promise<void>
  /** ผู้ใช้กดออกจากระบบเอง: แจ้งเซิร์ฟเวอร์ปิดเซสชัน (token ใบเดิมใช้ไม่ได้อีก) แล้วล้างเครื่อง */
  logout: () => void
}

const AuthContext = createContext<AuthState | null>(null)

const EXPIRED_DEFAULT = 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่'
const CHECK_EVERY_MS = 15_000

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null | undefined>(getToken() ? undefined : null)
  const [notice, setNotice] = useState('')

  /** จบเซสชันในเครื่อง (ไม่ยิง API) — ใช้เมื่อเซิร์ฟเวอร์สั่ง 401 หรือหมดเวลาที่หน้าบ้านเห็นเอง */
  const endLocal = useCallback((message?: string) => {
    setToken(null)
    setUser(null)
    setNotice(message ?? '')
  }, [])

  const logout = useCallback(() => {
    // แจ้งเซิร์ฟเวอร์แบบไม่รอผล (ล้มเหลวก็ออกจากเครื่องอยู่ดี) ต้องส่งก่อนล้าง token
    api.post('logout').catch(() => undefined)
    endLocal('')
  }, [endLocal])

  // เปิดแอปแล้วมี token ค้างอยู่ → ถามเซิร์ฟเวอร์ว่ายังใช้ได้ไหม (บทบาทอ่านจากฐาน ไม่ใช่จาก token)
  useEffect(() => {
    setSessionExpiredHandler(endLocal)
    if (!getToken()) return
    let cancelled = false
    api
      .get<SessionUser>('me')
      .then((u) => {
        if (!cancelled) setUser(u)
      })
      .catch(() => {
        // 401 → handler ล้าง session แล้ว · ต่อเซิร์ฟเวอร์ไม่ได้ → ถือว่ายังไม่ล็อกอิน (token ยังอยู่ ลองใหม่ได้)
        if (!cancelled) setUser(null)
      })
    return () => {
      cancelled = true
      setSessionExpiredHandler(null)
    }
  }, [endLocal])

  // หน้าบ้านเห็นเองว่า token หมดอายุ (ไม่มีการใช้งานเกินกำหนด/ครบเพดานรวม) → ออกจากระบบทันที ไม่รอให้กดแล้วค่อยเด้ง
  // ข้อมูลที่ค้างบนจอจะได้ไม่ค้างให้คนอื่นเห็นเมื่อผู้ใช้ลุกไป — ตรวจทุก 15 วินาที และตอนกลับมาที่แท็บ
  useEffect(() => {
    if (!user) return
    const check = () => {
      if (isExpired(getToken())) endLocal(EXPIRED_DEFAULT)
    }
    const id = window.setInterval(check, CHECK_EVERY_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', check)
    }
  }, [user, endLocal])

  const login = useCallback(async (username: string, password: string) => {
    const result = await api.post<LoginResult>('login', { username, password })
    setToken(result.token)
    setNotice('')
    setUser(result.user)
  }, [])

  const value = useMemo(() => ({ user, notice, login, logout }), [user, notice, login, logout])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth ต้องอยู่ใต้ AuthProvider')
  return ctx
}
