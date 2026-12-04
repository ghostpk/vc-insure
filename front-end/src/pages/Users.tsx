import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { IconEdit, IconPlus, IconSearch } from '@/components/icons'
import { confirmAction, toast } from '@/lib/alert'
import { api, ApiError, type AuthSource, type HisUser, type HisUserHit, type Role, type UserRow } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatDateTime } from '@/lib/format'
import { ROLE_LABEL, ROLES } from '@/lib/roles'

const PRIVILEGED: Role[] = ['admin', 'superadmin']

export function UsersPage() {
  const { user: me } = useAuth()
  const isSuper = me?.role === 'superadmin'
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Partial<UserRow> | null>(null)
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<UserRow[]>('users') })

  const unlock = useMutation({
    mutationFn: (id: number) => api.post('user_unlock', { id }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['users'] })
      toast('ปลดล็อกเรียบร้อย')
    },
  })

  async function onUnlock(u: UserRow) {
    if (await confirmAction('ปลดล็อกบัญชี', `ปลดล็อก ${u.username} ให้เข้าสู่ระบบได้อีกครั้ง?`, 'ปลดล็อก')) unlock.mutate(u.id)
  }

  /** แอดมินธรรมดาแก้บัญชีผู้ดูแลระบบไม่ได้ (back-end ตรวจซ้ำ) */
  const canEditRow = (u: UserRow) => isSuper || !PRIVILEGED.includes(u.role)

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ตั้งค่า</p>
        <h1>ผู้ใช้งาน</h1>
      </header>

      <p className="notice" role="note">
        ผู้ใช้เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่านของ <strong>HOSxP</strong> แต่ต้องมีชื่ออยู่ในรายการนี้ก่อน ใครที่ไม่ได้ถูกเพิ่มชื่อจะเข้าไม่ได้
        แม้รหัสผ่าน HOSxP จะถูกต้อง · ค้นชื่อจากรายชื่อ HOSxP ด้านล่างแล้วกด "เพิ่ม" · บัญชีที่ใส่รหัสผ่านผิดติดกันเกินกำหนดจะถูกล็อกชั่วคราว ปลดล็อกได้ทันที ·
        หน้านี้เปิดให้เฉพาะผู้ที่ได้รับมอบหมายให้จัดการผู้ใช้เท่านั้น
      </p>

      <HisSearch onPick={(h) => setEditing({ username: h.username, officer_id: h.officer_id ?? null, fullname: h.name, role: 'staff', active: true, auth_source: 'his' })} />

      <section className="toolbar">
        <p className="muted" style={{ margin: 0 }}>
          {users.data ? `${users.data.length.toLocaleString('th-TH')} บัญชี` : ''}
        </p>
        <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditing({ role: 'staff', active: true, auth_source: 'his' })}>
          <IconPlus /> เพิ่มด้วยการพิมพ์ชื่อผู้ใช้เอง
        </button>
      </section>

      {users.isError && (
        <p className="alert alert--error" role="alert">
          {users.error instanceof ApiError ? users.error.message : 'โหลดรายชื่อไม่สำเร็จ'}
        </p>
      )}

      <div className="table-wrap">
        <table className="data-table data-table--stack">
          <caption className="sr-only">รายชื่อผู้ใช้งานระบบ</caption>
          <thead>
            <tr>
              <th scope="col">ชื่อผู้ใช้</th>
              <th scope="col">ชื่อ-สกุล</th>
              <th scope="col">บทบาท</th>
              <th scope="col">รหัสผ่าน</th>
              <th scope="col">สถานะ</th>
              <th scope="col">เข้าสู่ระบบล่าสุด</th>
              <th scope="col">
                <span className="sr-only">การทำงาน</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.data?.map((u) => (
              <tr key={u.id}>
                <td>
                  <strong>{u.username}</strong>
                  {u.username === me?.username && <span className="muted"> (คุณ)</span>}
                  {u.officer_id != null && (
                    <>
                      <br />
                      <span className="muted mono">officer_id {u.officer_id}</span>
                    </>
                  )}
                </td>
                <td data-label="ชื่อ-สกุล">{u.fullname}</td>
                <td data-label="บทบาท">
                  <span className={`badge ${PRIVILEGED.includes(u.role) ? 'badge--admin' : 'badge--neutral'}`}>{ROLE_LABEL[u.role]}</span>
                </td>
                <td data-label="รหัสผ่าน">{u.auth_source === 'his' ? 'HOSxP' : 'ในระบบ (สำรอง)'}</td>
                <td data-label="สถานะ">
                  {!u.active ? (
                    <span className="badge badge--neutral">ปิดใช้งาน</span>
                  ) : u.locked ? (
                    <span className="badge badge--danger">ถูกล็อก</span>
                  ) : (
                    <span className="badge badge--success">ใช้งานได้</span>
                  )}
                </td>
                <td className="muted" data-label="เข้าสู่ระบบล่าสุด">{formatDateTime(u.last_login_at)}</td>
                <td className="actions-cell">
                  {canEditRow(u) && (
                    <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditing(u)} aria-label={`แก้ไขผู้ใช้ ${u.username}`}>
                      <IconEdit /> แก้ไข
                    </button>
                  )}
                  {u.locked && (
                    <button type="button" className="btn btn--secondary btn--small" onClick={() => onUnlock(u)}>
                      ปลดล็อก
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && <UserEditor initial={editing} isSelf={editing.username === me?.username} isSuper={isSuper} onClose={() => setEditing(null)} />}
    </div>
  )
}

/** ค้นรายชื่อใน HOSxP จากชื่อผู้ใช้/ชื่อ-สกุลบางส่วน แล้วกด "เพิ่ม" → เปิดฟอร์มที่กรอกชื่อไว้ให้แล้ว (เลือกบทบาทแล้วบันทึก) */
function HisSearch({ onPick }: { onPick: (h: HisUserHit) => void }) {
  const [text, setText] = useState('')
  const [term, setTerm] = useState('')
  const hits = useQuery({
    queryKey: ['his-users', term],
    queryFn: () => api.get<HisUserHit[]>('his_users', { t: term }),
    enabled: term.length >= 2,
    staleTime: 0,
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setTerm(text.trim())
  }

  return (
    <section className="card stack" aria-label="ค้นรายชื่อจาก HOSxP">
      <h2>เพิ่มผู้ใช้จากรายชื่อ HOSxP</h2>
      <form onSubmit={onSubmit} role="search" className="inline-row">
        <label htmlFor="his-q" className="sr-only">
          ชื่อผู้ใช้หรือชื่อ-สกุล
        </label>
        <input
          id="his-q"
          className="field__input"
          type="search"
          value={text}
          placeholder="พิมพ์ชื่อ-สกุล ชื่อผู้ใช้ หรือรหัส officer_id (อย่างน้อย 2 ตัวอักษร)"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn btn--primary btn--small" disabled={text.trim().length < 2 || hits.isFetching}>
          <IconSearch /> {hits.isFetching ? 'กำลังค้น…' : 'ค้นหา'}
        </button>
      </form>

      {hits.isError && (
        <p className="alert alert--error" role="alert">
          {hits.error instanceof ApiError ? hits.error.message : 'ค้นหาไม่สำเร็จ'}
        </p>
      )}
      {hits.data && hits.data.length === 0 && <p className="muted">ไม่พบรายชื่อที่ตรงกับ "{term}" ใน HOSxP</p>}
      {hits.data && hits.data.length > 0 && (
        <div className="table-wrap">
          <table className="data-table data-table--stack">
            <caption className="sr-only">ผลการค้นหาใน HOSxP</caption>
            <thead>
              <tr>
                <th scope="col">ชื่อ-สกุล</th>
                <th scope="col">ชื่อผู้ใช้</th>
                <th scope="col">สถานะ</th>
                <th scope="col">
                  <span className="sr-only">การทำงาน</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {hits.data.map((h) => (
                <tr key={`${h.officer_id ?? ''}:${h.username}`}>
                  <td data-label="ชื่อ-สกุล">{h.name || '—'}</td>
                  <td data-label="ชื่อผู้ใช้">
                    <strong>{h.username}</strong>
                    {h.officer_id != null && (
                      <>
                        <br />
                        <span className="muted mono">officer_id {h.officer_id}</span>
                      </>
                    )}
                  </td>
                  <td data-label="สถานะ">
                    {h.added ? (
                      <span className="badge badge--success">อยู่ในระบบแล้ว · {ROLE_LABEL[h.added_role as Role] ?? h.added_role}</span>
                    ) : h.disabled ? (
                      <span className="badge badge--neutral">ปิดใช้งานใน HOSxP</span>
                    ) : (
                      <span className="badge badge--neutral">ยังไม่ได้เพิ่ม</span>
                    )}
                  </td>
                  <td className="actions-cell">
                    {!h.added && (
                      <button type="button" className="btn btn--primary btn--small" disabled={h.disabled} onClick={() => onPick(h)} aria-label={`เพิ่ม ${h.name || h.username} เข้าระบบ`}>
                        <IconPlus /> เพิ่ม
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hits.data && hits.data.length >= 30 && <p className="field__hint">แสดง 30 รายแรก — พิมพ์ให้เฉพาะเจาะจงขึ้นเพื่อกรอง</p>}
    </section>
  )
}

function UserEditor({ initial, isSelf, isSuper, onClose }: { initial: Partial<UserRow>; isSelf: boolean; isSuper: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const isNew = initial.id === undefined
  const [username, setUsername] = useState(initial.username ?? '')
  const [officerId, setOfficerId] = useState(initial.officer_id != null ? String(initial.officer_id) : '')
  const [fullname, setFullname] = useState(initial.fullname ?? '')
  const [role, setRole] = useState<Role>(initial.role ?? 'staff')
  const [source, setSource] = useState<AuthSource>(initial.auth_source ?? 'his')
  const [active, setActive] = useState(initial.active ?? true)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [lookupNote, setLookupNote] = useState('')

  // แอดมินธรรมดาตั้งบทบาท admin/superadmin ไม่ได้ (back-end ตรวจซ้ำ) — ซ่อนตัวเลือกที่กดแล้วจะถูกปฏิเสธ
  const roleOptions = ROLES.filter((r) => isSuper || !PRIVILEGED.includes(r))

  const lookup = useMutation({
    mutationFn: () => api.get<HisUser>('his_user', { t: username.trim() }),
    onSuccess: (u) => {
      setLookupNote(`พบใน HOSxP: ${u.name || u.username}${u.officer_id != null ? ` (officer_id ${u.officer_id})` : ''}`)
      if (!fullname.trim() && u.name) setFullname(u.name)
      if (u.officer_id != null) setOfficerId(String(u.officer_id))
    },
    onError: (e) => setLookupNote(e instanceof ApiError ? e.message : 'ค้นหาใน HOSxP ไม่สำเร็จ'),
  })

  const save = useMutation({
    mutationFn: () =>
      api.post('user_save', {
        id: initial.id,
        username: username.trim(),
        officer_id: officerId.trim() !== '' ? Number(officerId.trim()) : null,
        fullname: fullname.trim(),
        role,
        auth_source: source,
        active,
        password: source === 'local' ? password : '',
      }),
    onSuccess: async () => {
      await Promise.all([qc.invalidateQueries({ queryKey: ['users'] }), qc.invalidateQueries({ queryKey: ['his-users'] })])
      toast(isNew ? 'เพิ่มรายชื่อเรียบร้อย ผู้ใช้เข้าสู่ระบบได้แล้ว' : 'บันทึกเรียบร้อย')
      onClose()
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่'),
  })

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError('')
    save.mutate()
  }

  return (
    <Modal
      title={isNew ? 'เพิ่มรายชื่อผู้ใช้' : `แก้ไขผู้ใช้ ${initial.username}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" form="user-form" className="btn btn--primary btn--auto" disabled={save.isPending}>
            {save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </>
      }
    >
      <form id="user-form" onSubmit={onSubmit} autoComplete="off">
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}
        {isSelf && (
          <p className="notice" role="note">
            แก้บทบาทหรือปิดบัญชีของตัวเองไม่ได้ (กันล็อกตัวเองออก) ให้ผู้ดูแลคนอื่นทำแทน
          </p>
        )}
        <div className="field">
          <label className="field__label" htmlFor="u-name">
            ชื่อผู้ใช้ (ตรงกับ HOSxP)
          </label>
          <div className="inline-row">
            <input id="u-name" className="field__input" value={username} disabled={!isNew} required minLength={3} maxLength={50} autoCapitalize="none" spellCheck={false} onChange={(e) => { setUsername(e.target.value); setLookupNote('') }} />
            {isNew && source === 'his' && (
              <button type="button" className="btn btn--secondary btn--small" disabled={lookup.isPending || username.trim().length < 3} onClick={() => lookup.mutate()}>
                <IconSearch /> ค้นใน HOSxP
              </button>
            )}
          </div>
          {lookupNote ? (
            <p className="field__hint" role="status">{lookupNote}</p>
          ) : (
            <p className="field__hint">ตัวอักษรอังกฤษ ตัวเลข . _ - ยาว 3–50 ตัว (เปลี่ยนภายหลังไม่ได้) กด "ค้นใน HOSxP" เพื่อตรวจว่าพิมพ์ถูกและเติมชื่อ-สกุลให้</p>
          )}
        </div>
        <div className="field">
          <label className="field__label" htmlFor="u-full">
            ชื่อ-สกุล
          </label>
          <input id="u-full" className="field__input" value={fullname} required maxLength={150} onChange={(e) => setFullname(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="u-oid">
            รหัสเจ้าหน้าที่ HOSxP (officer_id)
          </label>
          <input id="u-oid" className="field__input mono" type="number" min={1} value={officerId} placeholder="เติมอัตโนมัติเมื่อเลือกจากรายชื่อ HOSxP" onChange={(e) => setOfficerId(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="u-role">
            บทบาท
          </label>
          <select id="u-role" className="field__input" value={role} disabled={isSelf} onChange={(e) => setRole(e.target.value as Role)}>
            {/* บทบาทปัจจุบันต้องอยู่ในตัวเลือกเสมอ (กัน select แสดงผิดตอนแอดมินดูบัญชีที่เลื่อนระดับแล้ว) */}
            {(roleOptions.includes(role) ? roleOptions : [...roleOptions, role]).map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
          {!isSuper && <p className="field__hint">ตั้งบทบาทผู้ดูแลระบบและผู้ดูแลสูงสุดได้เฉพาะผู้ดูแลสูงสุด</p>}
        </div>
        {isSuper && (
          <div className="field">
            <label className="field__label" htmlFor="u-src">
              รหัสผ่านที่ใช้เข้าสู่ระบบ
            </label>
            <select id="u-src" className="field__input" value={source} disabled={isSelf} onChange={(e) => setSource(e.target.value as AuthSource)}>
              <option value="his">รหัสผ่านของ HOSxP (แนะนำ)</option>
              <option value="local">รหัสผ่านในระบบนี้ (บัญชีสำรอง เผื่อ HOSxP ล่ม)</option>
            </select>
          </div>
        )}
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={active} disabled={isSelf} onChange={(e) => setActive(e.target.checked)} /> เปิดใช้งานบัญชี
          </label>
        </div>
        {source === 'local' && (
          <div className="field">
            <label className="field__label" htmlFor="u-pass">
              {isNew || initial.auth_source !== 'local' ? 'รหัสผ่านเริ่มต้น' : 'รีเซ็ตรหัสผ่าน (เว้นว่าง = ไม่เปลี่ยน)'}
            </label>
            <input id="u-pass" className="field__input" type="password" autoComplete="new-password" value={password} required={isNew || initial.auth_source !== 'local'} minLength={10} onChange={(e) => setPassword(e.target.value)} />
            <p className="field__hint">อย่างน้อย 10 ตัวอักษร</p>
          </div>
        )}
      </form>
    </Modal>
  )
}
