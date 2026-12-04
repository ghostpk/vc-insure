import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from '@/lib/alert'
import { api, ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { ROLE_LABEL } from '@/lib/roles'

export function AccountPage() {
  const { user } = useAuth()
  const [oldPw, setOldPw] = useState('')
  const [newPw, setNewPw] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')

  const change = useMutation({
    mutationFn: () => api.post('change_password', { old_password: oldPw, new_password: newPw }),
    onSuccess: () => {
      setOldPw('')
      setNewPw('')
      setAgain('')
      toast('เปลี่ยนรหัสผ่านเรียบร้อย')
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาลองใหม่'),
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    if (newPw !== again) {
      setError('รหัสผ่านใหม่สองช่องไม่ตรงกัน')
      return
    }
    change.mutate()
  }

  if (!user) return null
  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">บัญชี</p>
        <h1>บัญชีของฉัน</h1>
      </header>

      <section className="card" aria-labelledby="h-me">
        <h2 id="h-me">ข้อมูลผู้ใช้</h2>
        <dl className="kv">
          <dt>ชื่อผู้ใช้</dt>
          <dd>{user.username}</dd>
          <dt>ชื่อ-สกุล</dt>
          <dd>{user.fullname}</dd>
          <dt>บทบาท</dt>
          <dd>{ROLE_LABEL[user.role]}</dd>
          <dt>รหัสผ่าน</dt>
          <dd>{user.auth_source === 'his' ? 'ใช้รหัสผ่านของ HOSxP' : 'รหัสผ่านในระบบนี้ (บัญชีสำรอง)'}</dd>
        </dl>
      </section>

      {user.auth_source === 'his' ? (
        <p className="notice" role="note">
          บัญชีนี้เข้าสู่ระบบด้วยรหัสผ่านของ HOSxP — ถ้าต้องการเปลี่ยนรหัสผ่าน ให้เปลี่ยนที่โปรแกรม HOSxP
        </p>
      ) : (
      <section className="card" aria-labelledby="h-pw">
        <h2 id="h-pw">เปลี่ยนรหัสผ่าน</h2>
        <form onSubmit={onSubmit} className="form-narrow">
          {error && (
            <p className="alert alert--error" role="alert">
              {error}
            </p>
          )}
          <div className="field">
            <label className="field__label" htmlFor="pw-old">
              รหัสผ่านเดิม
            </label>
            <input id="pw-old" className="field__input" type="password" autoComplete="current-password" required value={oldPw} onChange={(e) => setOldPw(e.target.value)} />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="pw-new">
              รหัสผ่านใหม่
            </label>
            <input id="pw-new" className="field__input" type="password" autoComplete="new-password" required minLength={10} value={newPw} onChange={(e) => setNewPw(e.target.value)} />
            <p className="field__hint">อย่างน้อย 10 ตัวอักษร</p>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="pw-again">
              พิมพ์รหัสผ่านใหม่อีกครั้ง
            </label>
            <input id="pw-again" className="field__input" type="password" autoComplete="new-password" required value={again} onChange={(e) => setAgain(e.target.value)} />
          </div>
          <button type="submit" className="btn btn--primary btn--auto" disabled={change.isPending}>
            {change.isPending ? 'กำลังบันทึก…' : 'เปลี่ยนรหัสผ่าน'}
          </button>
        </form>
      </section>
      )}
    </div>
  )
}
