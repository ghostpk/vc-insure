import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { IconEdit, IconPlus } from '@/components/icons'
import { toast } from '@/lib/alert'
import { api, ApiError, type MapStatus, type PttypeMapResult, type PttypeRow, type SchemeRow } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

/** inactive = "กลุ่มยกเลิกใช้" (HOSxP ตั้ง isuse = N) */
type Filter = 'all' | MapStatus | 'inactive'

const PAGE_SIZE = 50

const STATUS_LABEL: Record<MapStatus, string> = {
  unmapped: 'ยังไม่จับคู่',
  guess: 'ระบบเดา (รอยืนยัน)',
  confirmed: 'ยืนยันแล้ว',
}
const STATUS_BADGE: Record<MapStatus, string> = {
  unmapped: 'badge--danger',
  guess: 'badge--dispatcher',
  confirmed: 'badge--success',
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

/** เลิกใช้จริง: ผู้ดูแลตั้งเอง > HOSxP (หลังบ้านรุ่นเก่าไม่ส่ง inactive มา ใช้ isuse ของ HOSxP แทน) */
function isInactive(r: PttypeRow): boolean {
  if (r.inactive !== undefined) return r.inactive
  return r.his_isuse === 0
}

const schemeLabel = (main: string, sub: string) => (main ? (sub ? `${main} / ${sub}` : main) : '—')

export function SchemesPage() {
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('all')
  const [text, setText] = useState('')
  const [hideInactive, setHideInactive] = useState(false)
  const [schemeFilter, setSchemeFilter] = useState('') // '' = ทุกสิทธิ · '-' = ยังไม่ระบุ · อื่นๆ = รหัสสิทธิหลัก
  const [page, setPage] = useState(0)
  const [editing, setEditing] = useState<PttypeRow | null>(null)
  const [editingScheme, setEditingScheme] = useState<Partial<SchemeRow> | null>(null)
  const [syncError, setSyncError] = useState('')
  const search = useDebounced(text.trim(), 300)

  const map = useQuery({
    queryKey: ['pttype-map', filter, search, hideInactive, schemeFilter, page],
    queryFn: () => api.get<PttypeMapResult>('pttype_map', { t: filter === 'inactive' ? 'all' : filter, group: filter === 'inactive' ? 'inactive' : '', q: search, hide: hideInactive ? 1 : 0, scheme: schemeFilter, limit: PAGE_SIZE, offset: page * PAGE_SIZE }),
    placeholderData: (prev) => prev,
  })
  const schemes = useQuery({ queryKey: ['schemes'], queryFn: () => api.get<SchemeRow[]>('schemes') })

  const sync = useMutation({
    mutationFn: () => api.post<{ total: number; new: number }>('pttype_sync'),
    onMutate: () => setSyncError(''),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ['pttype-map'] })
      toast(`ดึงจาก HOSxP แล้ว: ${r.new} สิทธิใหม่ (ทั้งหมด ${r.total} สิทธิ)`)
    },
    onError: (e) => setSyncError(e instanceof ApiError ? e.message : 'ดึงข้อมูลไม่สำเร็จ กรุณาลองใหม่'),
  })

  const counts = map.data?.counts
  // หลังบ้านรุ่นใหม่แบ่งหน้าและเรียงตามรหัสให้ (ส่ง total มา) · รุ่นเก่าส่งทั้งหมดมาโดยไม่มี total → แบ่งหน้า/เรียงตามรหัสที่หน้าบ้านแทน
  const serverPaged = typeof map.data?.total === 'number'
  const allItems = (map.data?.items ?? []).filter(
    (r) =>
      serverPaged ||
      ((schemeFilter === '' || (schemeFilter === '-' ? r.scheme_main === '' : r.scheme_main === schemeFilter)) && (filter !== 'inactive' || isInactive(r))),
  )
  const total = serverPaged ? (map.data?.total ?? 0) : allItems.length
  const rows = serverPaged
    ? allItems
    : [...allItems].sort((a, b) => a.pttype.localeCompare(b.pttype)).slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
  const mainSchemes = (schemes.data ?? []).filter((s) => s.scheme_sub === '')
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const tabs: { id: Filter; label: string; n: number | null }[] = [
    { id: 'all', label: 'ทั้งหมด', n: counts ? counts.unmapped + counts.guess + counts.confirmed : null },
    { id: 'unmapped', label: 'ยังไม่จับคู่', n: counts?.unmapped ?? null },
    { id: 'guess', label: 'รอยืนยัน', n: counts?.guess ?? null },
    { id: 'confirmed', label: 'ยืนยันแล้ว', n: counts?.confirmed ?? null },
    { id: 'inactive', label: 'ยกเลิกใช้', n: counts?.inactive ?? null },
  ]

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ตั้งค่า</p>
        <h1>สิทธิการรักษา</h1>
      </header>

      <p className="notice" role="note">
        ระบบดึงรายการสิทธิ (pttype) ทั้งหมดจาก HOSxP แล้ว<strong>เดา</strong>สิทธิหลักจากรหัส hipdata ให้ก่อน — ผู้ดูแลต้องกดตรวจและ<strong>ยืนยัน</strong>
        ทีละสิทธิ เพื่อกำหนดว่าสิทธิไหนเป็นสิทธิหลัก/ย่อยอะไร และ<strong>ติดตามการเบิก</strong>หรือไม่ (ค่าเริ่มต้น: ติดตามเฉพาะ UCS)
        เคสที่ใช้สิทธิที่ยังไม่จับคู่จะไม่ถูกนับในผลรายกองทุน
      </p>

      <section className="card" aria-labelledby="h-sync">
        <h2 id="h-sync">ดึงสิทธิจาก HOSxP</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          {counts?.last_sync ? `ดึงล่าสุด ${formatDateTime(counts.last_sync)}` : 'ยังไม่เคยดึง'} · ติดตามการเบิกอยู่ {counts?.tracked ?? 0} สิทธิ
        </p>
        {syncError && (
          <p className="alert alert--error" role="alert">
            {syncError}
          </p>
        )}
        <button type="button" className="btn btn--primary btn--auto" disabled={sync.isPending} onClick={() => sync.mutate()}>
          {sync.isPending ? 'กำลังดึง…' : 'ดึงสิทธิจาก HOSxP'}
        </button>
        <p className="field__hint">การดึงไม่ทับสิทธิที่ผู้ดูแลยืนยันไว้แล้ว ดึงซ้ำได้เมื่อ HOSxP เพิ่มสิทธิใหม่</p>
      </section>

      <section className="toolbar" aria-label="กรองรายการสิทธิ">
        <div className="role-tabs" role="group" aria-label="สถานะการจับคู่">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`role-tab${filter === t.id ? ' role-tab--active' : ''}`}
              aria-pressed={filter === t.id}
              onClick={() => {
                setFilter(t.id)
                setPage(0)
              }}
            >
              {t.label}
              {t.n !== null && <span className="role-tab__count"> ({t.n.toLocaleString('th-TH')})</span>}
            </button>
          ))}
        </div>
        <div className="toolbar__search field__control">
          <label htmlFor="pt-search" className="sr-only">
            ค้นหารหัสสิทธิหรือชื่อสิทธิ
          </label>
          <input id="pt-search" type="search" className="field__input" placeholder="รหัส (เช่น 01) หรือชื่อสิทธิ" value={text} onChange={(e) => {
              setText(e.target.value)
              setPage(0)
            }} />
        </div>
        <div className="field__control scheme-filter">
          <label htmlFor="pt-scheme" className="sr-only">
            กรองตามสิทธิในระบบนี้
          </label>
          <select
            id="pt-scheme"
            className="field__input"
            value={schemeFilter}
            onChange={(e) => {
              setSchemeFilter(e.target.value)
              setPage(0)
            }}
          >
            <option value="">ทุกสิทธิในระบบนี้</option>
            {mainSchemes.map((s) => (
              <option key={s.scheme_main} value={s.scheme_main}>
                {s.scheme_main} · {s.name}
              </option>
            ))}
            <option value="-">ยังไม่ระบุสิทธิ</option>
          </select>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={hideInactive}
            disabled={filter === 'inactive'}
            onChange={(e) => {
              setHideInactive(e.target.checked)
              setPage(0)
            }}
          />{' '}
          ซ่อนสิทธิที่เลิกใช้ (ในแท็บอื่น){hideInactive && counts && counts.hidden_inactive > 0 ? ` (ซ่อนอยู่ ${counts.hidden_inactive})` : ''}
        </label>
      </section>

      {map.isError && (
        <p className="alert alert--error" role="alert">
          {map.error instanceof ApiError ? map.error.message : 'โหลดรายการสิทธิไม่สำเร็จ'}
        </p>
      )}

      {map.data && map.data.items.length === 0 ? (
        <div className="empty-card">
          <h2 className="empty-card__title">{counts && counts.unmapped + counts.guess + counts.confirmed === 0 ? 'ยังไม่มีรายการสิทธิ' : 'ไม่พบสิทธิตามที่กรอง'}</h2>
          <p>{counts && counts.unmapped + counts.guess + counts.confirmed === 0 ? 'กด "ดึงสิทธิจาก HOSxP" ด้านบนเพื่อเริ่มต้น' : 'ลองเปลี่ยนตัวกรองหรือคำค้น'}</p>
        </div>
      ) : (
        <div className="table-wrap" aria-busy={map.isFetching}>
          <table className="data-table data-table--stack">
            <caption className="sr-only">รายการสิทธิจาก HOSxP และสิทธิที่จับคู่</caption>
            <thead>
              <tr>
                <th scope="col">รหัส</th>
                <th scope="col">ชื่อสิทธิใน HOSxP</th>
                <th scope="col">สิทธิในระบบนี้</th>
                <th scope="col">ติดตามเบิก</th>
                <th scope="col">สถานะ</th>
                <th scope="col">
                  <span className="sr-only">การทำงาน</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.pttype}>
                  <td className="code-cell">
                    <strong>{r.pttype}</strong>
                    {r.his_hipdata_code && (
                      <>
                        <br />
                        <span className="muted">{r.his_hipdata_code}</span>
                      </>
                    )}
                  </td>
                  <td data-label="ชื่อสิทธิใน HOSxP">
                    {r.his_name}
                    {isInactive(r) && (
                      <>
                        {' '}
                        <span className="badge badge--neutral">เลิกใช้{r.inactive_override === 1 ? ' (ตั้งเอง)' : ''}</span>
                      </>
                    )}
                    {!isInactive(r) && r.his_isuse === 0 && <span className="muted"> (HOSxP ตั้งเลิกใช้ แต่ตั้งว่ายังใช้อยู่)</span>}
                  </td>
                  <td data-label="สิทธิในระบบนี้">{schemeLabel(r.scheme_main, r.scheme_sub)}</td>
                  <td data-label="ติดตามเบิก">{r.track ? 'ติดตาม' : '—'}</td>
                  <td data-label="สถานะ">
                    <span className={`badge ${STATUS_BADGE[r.map_status]}`}>{STATUS_LABEL[r.map_status]}</span>
                  </td>
                  <td className="actions-cell">
                    <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditing(r)} aria-label={`จับคู่สิทธิ ${r.pttype} ${r.his_name}`}>
                      <IconEdit /> {r.map_status === 'confirmed' ? 'แก้ไข' : 'ตรวจ/ยืนยัน'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="pager" aria-label="เลือกหน้ารายการสิทธิ">
          <button type="button" className="btn btn--secondary btn--small" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            ก่อนหน้า
          </button>
          <span>
            หน้า {page + 1} / {pages} · ทั้งหมด {total.toLocaleString('th-TH')} สิทธิ (เรียงตามรหัส)
          </span>
          <button type="button" className="btn btn--secondary btn--small" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            ถัดไป
          </button>
        </nav>
      )}

      <section className="stack" aria-labelledby="h-schemes">
        <div className="toolbar">
          <div>
            <h2 id="h-schemes" style={{ margin: 0 }}>
              รายการสิทธิหลัก/ย่อยของระบบ
            </h2>
            <p className="muted" style={{ margin: 0 }}>สิทธิที่เลือกได้ตอนจับคู่ — เพิ่มสิทธิย่อยใหม่ได้ที่นี่</p>
          </div>
          <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditingScheme({ scheme_sub: '' })}>
            <IconPlus /> เพิ่มสิทธิ
          </button>
        </div>
        <div className="table-wrap">
          <table className="data-table data-table--stack">
            <caption className="sr-only">รายการสิทธิหลักและสิทธิย่อย</caption>
            <thead>
              <tr>
                <th scope="col">สิทธิ</th>
                <th scope="col">ชื่อ</th>
                <th scope="col">ผู้จ่าย</th>
                <th scope="col">กำหนดส่งตั้งต้น</th>
                <th scope="col">
                  <span className="sr-only">การทำงาน</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {schemes.data?.map((s) => (
                <tr key={`${s.scheme_main}/${s.scheme_sub}`}>
                  <td className="code-cell">
                    <strong>{schemeLabel(s.scheme_main, s.scheme_sub)}</strong>
                  </td>
                  <td data-label="ชื่อ">{s.name}</td>
                  <td data-label="ผู้จ่าย">{s.payer || '—'}</td>
                  <td data-label="กำหนดส่งตั้งต้น">{s.deadline_rule_default || '—'}</td>
                  <td className="actions-cell">
                    <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditingScheme(s)} aria-label={`แก้ไขสิทธิ ${schemeLabel(s.scheme_main, s.scheme_sub)}`}>
                      <IconEdit /> แก้ไข
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {editing && <PttypeEditor row={editing} schemes={schemes.data ?? []} onClose={() => setEditing(null)} />}
      {editingScheme && <SchemeEditor initial={editingScheme} onClose={() => setEditingScheme(null)} />}
    </div>
  )
}

function PttypeEditor({ row, schemes, onClose }: { row: PttypeRow; schemes: SchemeRow[]; onClose: () => void }) {
  const qc = useQueryClient()
  const [main, setMain] = useState(row.scheme_main)
  const [sub, setSub] = useState(row.scheme_sub)
  const [track, setTrack] = useState(row.track)
  const [rule, setRule] = useState(row.deadline_rule)
  const [usage, setUsage] = useState<'auto' | 'inactive' | 'active'>(row.inactive_override === 1 ? 'inactive' : row.inactive_override === 0 ? 'active' : 'auto')
  const [error, setError] = useState('')

  const mains = useMemo(() => schemes.filter((s) => s.scheme_sub === ''), [schemes])
  const subs = useMemo(() => schemes.filter((s) => s.scheme_main === main && s.scheme_sub !== ''), [schemes, main])
  const defaultRule = mains.find((s) => s.scheme_main === main)?.deadline_rule_default ?? ''

  const save = useMutation({
    mutationFn: () => api.post('pttype_save', { pttype: row.pttype, scheme_main: main, scheme_sub: sub, track: main && usage !== 'inactive' ? track : false, deadline_rule: rule, usage }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pttype-map'] })
      toast('บันทึกการจับคู่เรียบร้อย')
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
      title={`จับคู่สิทธิ ${row.pttype}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" form="pttype-form" className="btn btn--primary btn--auto" disabled={save.isPending}>
            {save.isPending ? 'กำลังบันทึก…' : 'บันทึกและยืนยัน'}
          </button>
        </>
      }
    >
      <form id="pttype-form" onSubmit={onSubmit}>
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}
        <dl className="kv">
          <dt>ชื่อสิทธิใน HOSxP</dt>
          <dd>{row.his_name}</dd>
          <dt>hipdata</dt>
          <dd>{row.his_hipdata_code || '—'}</dd>
          <dt>ใน HOSxP</dt>
          <dd>{row.his_isuse === 0 ? 'ตั้งเป็นเลิกใช้' : row.his_isuse === 1 ? 'ใช้งานอยู่' : '—'}</dd>
        </dl>
        <div className="field">
          <label className="field__label" htmlFor="pt-usage">
            สถานะการใช้งานสิทธิ
          </label>
          <select id="pt-usage" className="field__input" value={usage} onChange={(e) => setUsage(e.target.value as 'auto' | 'inactive' | 'active')}>
            <option value="auto">ตาม HOSxP</option>
            <option value="inactive">เลิกใช้ (ไม่ใช้สิทธินี้แล้ว)</option>
            <option value="active">ยังใช้อยู่ (แม้ HOSxP ตั้งเป็นเลิกใช้)</option>
          </select>
          <p className="field__hint">สิทธิที่เลิกใช้จะไปอยู่แท็บ "ยกเลิกใช้" ซ่อนได้ด้วยตัวเลือก "ซ่อนสิทธิที่เลิกใช้" และไม่ติดตามการเบิก — การดึงสิทธิจาก HOSxP ซ้ำไม่ทับค่าที่ตั้งเอง</p>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="pt-main">
            สิทธิหลัก
          </label>
          <select
            id="pt-main"
            className="field__input"
            value={main}
            onChange={(e) => {
              setMain(e.target.value)
              setSub('')
            }}
          >
            <option value="">— ยังไม่ระบุ —</option>
            {mains.map((s) => (
              <option key={s.scheme_main} value={s.scheme_main}>
                {s.scheme_main} · {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="pt-sub">
            สิทธิย่อย
          </label>
          <select id="pt-sub" className="field__input" value={sub} disabled={!main} onChange={(e) => setSub(e.target.value)}>
            <option value="">— ไม่มีสิทธิย่อย —</option>
            {subs.map((s) => (
              <option key={s.scheme_sub} value={s.scheme_sub}>
                {s.scheme_sub} · {s.name}
              </option>
            ))}
          </select>
          {main && subs.length === 0 && <p className="field__hint">สิทธิหลักนี้ยังไม่มีสิทธิย่อย — เพิ่มได้ที่ "เพิ่มสิทธิ" ด้านล่างของหน้า</p>}
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={main && usage !== 'inactive' ? track : false} disabled={!main || usage === 'inactive'} onChange={(e) => setTrack(e.target.checked)} /> ติดตามการเบิกของสิทธินี้
          </label>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="pt-rule">
            กำหนดการส่งเฉพาะสิทธินี้ (ถ้าต่างจากตั้งต้น)
          </label>
          <input id="pt-rule" className="field__input" value={rule} maxLength={255} onChange={(e) => setRule(e.target.value)} />
          {defaultRule && <p className="field__hint">ตั้งต้นของสิทธิหลัก: {defaultRule}</p>}
        </div>
      </form>
    </Modal>
  )
}

function SchemeEditor({ initial, onClose }: { initial: Partial<SchemeRow>; onClose: () => void }) {
  const qc = useQueryClient()
  const isNew = initial.scheme_main === undefined
  const [main, setMain] = useState(initial.scheme_main ?? '')
  const [sub, setSub] = useState(initial.scheme_sub ?? '')
  const [name, setName] = useState(initial.name ?? '')
  const [payer, setPayer] = useState(initial.payer ?? '')
  const [rule, setRule] = useState(initial.deadline_rule_default ?? '')
  const [error, setError] = useState('')

  const save = useMutation({
    mutationFn: () => api.post('scheme_save', { scheme_main: main.trim(), scheme_sub: sub.trim(), name: name.trim(), payer: payer.trim(), deadline_rule_default: rule.trim() }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['schemes'] })
      toast('บันทึกเรียบร้อย')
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
      title={isNew ? 'เพิ่มสิทธิ' : `แก้ไขสิทธิ ${schemeLabel(main, sub)}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" form="scheme-form" className="btn btn--primary btn--auto" disabled={save.isPending}>
            {save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </>
      }
    >
      <form id="scheme-form" onSubmit={onSubmit} autoComplete="off">
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}
        <div className="field">
          <label className="field__label" htmlFor="sc-main">
            รหัสสิทธิหลัก
          </label>
          <input id="sc-main" className="field__input" value={main} disabled={!isNew} required maxLength={10} autoCapitalize="characters" spellCheck={false} onChange={(e) => setMain(e.target.value.toUpperCase())} />
          <p className="field__hint">ตัวพิมพ์ใหญ่/ตัวเลข 2–10 ตัว เช่น UCS, SSS (เปลี่ยนภายหลังไม่ได้)</p>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sc-sub">
            รหัสสิทธิย่อย
          </label>
          <input id="sc-sub" className="field__input" value={sub} disabled={!isNew} maxLength={30} spellCheck={false} onChange={(e) => setSub(e.target.value)} />
          <p className="field__hint">เว้นว่าง = สิทธิหลัก · ถ้ากรอก ต้องมีสิทธิหลักนั้นอยู่ก่อน</p>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sc-name">
            ชื่อสิทธิ
          </label>
          <input id="sc-name" className="field__input" value={name} required maxLength={200} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sc-payer">
            ผู้จ่าย
          </label>
          <input id="sc-payer" className="field__input" value={payer} maxLength={100} onChange={(e) => setPayer(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="sc-rule">
            กำหนดส่งตั้งต้น
          </label>
          <input id="sc-rule" className="field__input" value={rule} maxLength={255} onChange={(e) => setRule(e.target.value)} />
        </div>
      </form>
    </Modal>
  )
}
