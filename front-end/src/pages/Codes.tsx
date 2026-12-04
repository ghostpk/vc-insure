import { useEffect, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { Pager } from '@/components/Pager'
import { IconEdit, IconPlus, IconSearch } from '@/components/icons'
import { toast } from '@/lib/alert'
import { api, ApiError, type CodeKind, type CodeRow, type CodesResult, type CodeSummary } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { formatDateTime } from '@/lib/format'
import { hasRole } from '@/lib/roles'

const PAGE_SIZE = 50
type Tab = 'all' | CodeKind
const KIND_LABEL: Record<CodeKind, string> = { error: 'รหัส C', deny: 'DENY' }

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export function CodesPage() {
  const { user } = useAuth()
  const canEdit = hasRole(user?.role, 'lead')
  const [tab, setTab] = useState<Tab>('all')
  const [text, setText] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [editing, setEditing] = useState<Partial<CodeRow> | null>(null)
  const search = useDebounced(text.trim(), 300)

  const summary = useQuery({ queryKey: ['code-summary'], queryFn: () => api.get<CodeSummary>('code_summary') })
  const list = useQuery({
    queryKey: ['codes', tab, search, page, pageSize],
    queryFn: () => api.get<CodesResult>('codes', { t: tab, q: search, limit: pageSize, offset: page * pageSize }),
    placeholderData: (prev) => prev,
  })

  const total = list.data?.total ?? 0
  const countOf = (t: Tab) =>
    summary.data ? (t === 'all' ? summary.data.error.total + summary.data.deny.total : summary.data[t].total) : null

  const tabs: { id: Tab; label: string }[] = [
    { id: 'all', label: 'ทั้งหมด' },
    { id: 'error', label: 'รหัส C' },
    { id: 'deny', label: 'DENY' },
  ]

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ข้อมูลอ้างอิง</p>
        <h1>ค้นรหัส C / DENY</h1>
      </header>

      <p className="notice" role="note">
        รายการนี้มาจากเอกสารที่ สปสช. เผยแพร่ (รหัส C ฉบับ 2565, DENY ฉบับ 2564) จึงอาจไม่ครบรหัสใหม่ เช่น D566 ที่ยังไม่มีคำอธิบาย
        และการแยก "ความหมาย" กับ "วิธีแก้" ทำด้วยสคริปต์ ถ้าเจอที่ไม่ตรงให้หัวหน้างานแก้ได้ที่ปุ่ม "แก้ไข"
      </p>

      <section className="toolbar" aria-label="ค้นหาและกรอง">
        <div className="role-tabs" role="group" aria-label="ชนิดรหัส">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`role-tab${tab === t.id ? ' role-tab--active' : ''}`}
              aria-pressed={tab === t.id}
              onClick={() => {
                setTab(t.id)
                setPage(0)
              }}
            >
              {t.label}
              {countOf(t.id) !== null && <span className="role-tab__count"> ({countOf(t.id)?.toLocaleString('th-TH')})</span>}
            </button>
          ))}
        </div>
        <div className="toolbar__search field__control">
          <label htmlFor="code-search" className="sr-only">
            ค้นหารหัสหรือคำอธิบาย
          </label>
          <input
            id="code-search"
            type="search"
            className="field__input"
            placeholder="พิมพ์รหัส เช่น 217 หรือคำ เช่น คุมกำเนิด"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setPage(0)
            }}
          />
        </div>
        {canEdit && (
          <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditing({ kind: tab === 'error' ? 'error' : 'deny' })}>
            <IconPlus /> เพิ่มรหัส
          </button>
        )}
      </section>

      {list.isError && (
        <p className="alert alert--error" role="alert">
          {list.error instanceof ApiError ? list.error.message : 'โหลดรหัสไม่สำเร็จ'}
        </p>
      )}

      {list.data && list.data.items.length === 0 ? (
        <div className="empty-card">
          <span className="empty-card__icon">
            <IconSearch />
          </span>
          <h2 className="empty-card__title">ไม่พบรหัสที่ค้นหา</h2>
          <p>ลองพิมพ์ให้สั้นลง หรือเปลี่ยนเป็นค้นทั้งหมด
            {canEdit ? ' ถ้าเป็นรหัสใหม่ที่ สปสช. เพิ่งประกาศ กด "เพิ่มรหัส" ได้' : ''}</p>
        </div>
      ) : (
        <div className="table-wrap" aria-busy={list.isFetching}>
          <table className="data-table data-table--stack">
            <caption className="sr-only">ผลการค้นหารหัส {total.toLocaleString('th-TH')} รายการ</caption>
            <thead>
              <tr>
                <th scope="col">รหัส</th>
                <th scope="col">ความหมาย</th>
                <th scope="col">วิธีแก้</th>
                <th scope="col">ที่มา</th>
                {canEdit && <th scope="col"><span className="sr-only">การทำงาน</span></th>}
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((c) => (
                <tr key={`${c.kind}:${c.code}`}>
                  <td className="code-cell">
                    <strong>{c.code}</strong>
                    <br />
                    <span className={`badge ${c.kind === 'error' ? 'badge--dispatcher' : 'badge--danger'}`}>{KIND_LABEL[c.kind]}</span>
                  </td>
                  <td data-label="ความหมาย">{c.description}</td>
                  <td data-label="วิธีแก้">{c.fix ?? <span className="muted">—</span>}</td>
                  <td className="muted source-cell" data-label="ที่มา">
                    {c.updated_by ? (
                      <>
                        <span className="badge badge--admin">แก้ในระบบ</span>
                        <br />
                        {c.updated_by} · {formatDateTime(c.updated_at)}
                      </>
                    ) : (
                      c.source
                    )}
                  </td>
                  {canEdit && (
                    <td>
                      <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditing(c)} aria-label={`แก้ไขรหัส ${c.code}`}>
                        <IconEdit /> แก้ไข
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Pager
        page={page}
        pageSize={pageSize}
        total={total}
        onPage={(p) => {
          setPage(p)
          window.scrollTo?.({ top: 0 })
        }}
        onPageSize={(s) => {
          setPageSize(s)
          setPage(0)
        }}
      />

      {editing && <CodeEditor initial={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}

function CodeEditor({ initial, onClose }: { initial: Partial<CodeRow>; onClose: () => void }) {
  const qc = useQueryClient()
  const isNew = !initial.code
  const [kind, setKind] = useState<CodeKind>(initial.kind ?? 'deny')
  const [code, setCode] = useState(initial.code ?? '')
  const [description, setDescription] = useState(initial.description ?? '')
  const [fix, setFix] = useState(initial.fix ?? '')
  const [error, setError] = useState('')

  const save = useMutation({
    mutationFn: () => api.post('code_save', { kind, code: code.trim(), description: description.trim(), fix: fix.trim() }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['codes'] })
      await qc.invalidateQueries({ queryKey: ['code-summary'] })
      toast('บันทึกรหัสเรียบร้อย')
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
      title={isNew ? 'เพิ่มรหัส' : `แก้ไขรหัส ${initial.code}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" form="code-form" className="btn btn--primary btn--auto" disabled={save.isPending}>
            {save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </>
      }
    >
      <form id="code-form" onSubmit={onSubmit}>
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}
        <div className="field">
          <label className="field__label" htmlFor="ce-kind">
            ชนิด
          </label>
          <select id="ce-kind" className="field__input" value={kind} disabled={!isNew} onChange={(e) => setKind(e.target.value as CodeKind)}>
            <option value="error">รหัส C (Error Code ตัวเลข)</option>
            <option value="deny">DENY (เช่น H16, D566)</option>
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ce-code">
            รหัส
          </label>
          <input id="ce-code" className="field__input" value={code} disabled={!isNew} maxLength={20} required onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ce-desc">
            ความหมาย
          </label>
          <textarea id="ce-desc" className="field__input" rows={3} maxLength={2000} required value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label className="field__label" htmlFor="ce-fix">
            วิธีแก้ (ถ้ามี)
          </label>
          <textarea id="ce-fix" className="field__input" rows={3} maxLength={2000} value={fix} onChange={(e) => setFix(e.target.value)} />
          <p className="field__hint">ค่าเดิมถูกเก็บไว้ในบันทึกการใช้งาน เผื่อย้อนกลับ</p>
        </div>
      </form>
    </Modal>
  )
}
