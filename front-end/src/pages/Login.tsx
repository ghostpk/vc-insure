import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Credit } from '@/components/Credit'
import { IconEye, IconEyeOff } from '@/components/icons'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'

export function LoginPage() {
  const { user, login, notice } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const from = (location.state as { from?: string } | null)?.from ?? '/'

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const errorRef = useRef<HTMLParagraphElement>(null)

  // ข้อผิดพลาดแสดงในหน้า (role="alert") แล้วย้ายโฟกัสไปที่ข้อความ
  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])

  if (user) return <Navigate to={from} replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      await login(username.trim(), password)
      navigate(from, { replace: true })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่')
      setBusy(false)
    }
  }

  return (
    <div className="auth">
      <div className="auth__corner" aria-hidden="true" />
      <main className="auth__panel" id="main">
        <div className="auth__card">
          <img className="auth__logo" src={`${import.meta.env.BASE_URL}logo-full.png`} alt="โรงพยาบาลวชิระภูเก็ต" />
          <p className="auth__system">VC-Insure</p>
          <h1 className="auth__title">เข้าสู่ระบบ</h1>
          <p className="auth__subtitle">ติดตามการเบิกจ่ายสิทธิหลักประกันสุขภาพ (UC) สำหรับเจ้าหน้าที่</p>

          <form onSubmit={onSubmit} noValidate>
            {notice && !error && (
              <p className="notice" role="status">
                {notice}
              </p>
            )}
            {error && (
              <p ref={errorRef} tabIndex={-1} className="alert alert--error" role="alert" id="login-error">
                {error}
              </p>
            )}
            <div className="field">
              <label className="field__label" htmlFor="username">
                ชื่อผู้ใช้
              </label>
              <div className="field__control">
                <input
                  id="username"
                  className="field__input"
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  autoFocus
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'login-error' : undefined}
                />
              </div>
            </div>
            <div className="field">
              <label className="field__label" htmlFor="password">
                รหัสผ่าน
              </label>
              <div className="field__control">
                <input
                  id="password"
                  className="field__input field__input--with-action"
                  type={show ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? 'login-error' : undefined}
                />
                <button
                  type="button"
                  className="field__action"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  aria-pressed={show}
                >
                  {show ? <IconEyeOff /> : <IconEye />}
                </button>
              </div>
            </div>
            <button type="submit" className="btn btn--primary" disabled={busy} aria-busy={busy}>
              {busy && <span className="spinner" aria-hidden="true" />}
              {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
            </button>
          </form>
          <p className="auth__note">ลืมรหัสผ่านหรือเข้าไม่ได้ ให้ติดต่อผู้ดูแลระบบ (รหัสผ่านเปลี่ยนที่ HIS)</p>
        </div>
      </main>
      <Credit />
    </div>
  )
}
