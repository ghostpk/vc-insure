import { useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { IconEdit, IconPlus } from '@/components/icons'
import { confirmAction, toast } from '@/lib/alert'
import { api, ApiError, type AdpItem, type AdpList } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

/** ตั้งค่า › รายการพิเศษ (ADP): icode ใน HOSxP ที่ผูกกับกองทุนเฉพาะ — ตัวดึงเคสใช้ติดธงเพื่อวิเคราะห์ "กองทุนที่ส่งเบิกได้" */
export function AdpItemsPage() {
  const qc = useQueryClient()
  const [editing, setEditing] = useState<Partial<AdpItem> | null>(null)
  const list = useQuery({ queryKey: ['adp-items'], queryFn: () => api.get<AdpList>('adp_items') })

  const flagLabel = (flag: string) => list.data?.flags.find((f) => f.flag === flag)?.label ?? flag

  const remove = useMutation({
    mutationFn: (id: number) => api.post('adp_item_delete', { id }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['adp-items'] })
      toast('ลบรายการแล้ว')
    },
  })

  async function onDelete(it: AdpItem) {
    const ok = await confirmAction('ลบรายการนี้?', `รหัส ${it.icode} จะไม่ถูกนับเป็น "${flagLabel(it.flag)}" ตอนดึงข้อมูลครั้งถัดไป`, 'ลบ')
    if (ok) remove.mutate(it.id)
  }

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ตั้งค่า</p>
        <h1>รายการพิเศษ (ADP)</h1>
      </header>

      <p className="notice" role="note">
        รหัสรายการ (icode) ใน HOSxP ที่ รพ. ใช้คีย์รายการพิเศษ เช่น ส่งยาถึงบ้าน, Telemed, LAB นอกหน่วย — ระบบใช้ตรวจว่าเคสนี้มีรายการดังกล่าวหรือไม่ เพื่อวิเคราะห์ "กองทุนที่ส่งเบิกได้"
        · การเปลี่ยนมีผลกับการดึงข้อมูลครั้งถัดไป เคสที่ดึงมาแล้วจะอัปเดตเมื่อดึงช่วงวันที่นั้นใหม่ที่หน้า "รายการเคส"
      </p>

      <div className="toolbar">
        <button type="button" className="btn btn--primary btn--auto btn--small" onClick={() => setEditing({ active: true })}>
          <IconPlus /> เพิ่มรายการ
        </button>
      </div>

      {list.isError && (
        <p className="alert alert--error" role="alert">
          {list.error instanceof ApiError ? list.error.message : 'โหลดรายการไม่สำเร็จ'}
        </p>
      )}
      {list.data && !list.data.his_ok && (
        <p className="alert alert--warn" role="status">
          อ่านชื่อรายการจาก HOSxP ไม่ได้ในขณะนี้ — ยังตั้งค่าได้ตามปกติ
        </p>
      )}

      <div className="table-wrap" aria-busy={list.isFetching}>
        <table className="data-table data-table--stack">
          <caption className="sr-only">รายการพิเศษ (ADP) ที่ตั้งค่าไว้</caption>
          <thead>
            <tr>
              <th scope="col">กลุ่มรายการ</th>
              <th scope="col">รหัส (icode)</th>
              <th scope="col">ชื่อรายการใน HOSxP</th>
              <th scope="col">หมายเหตุ</th>
              <th scope="col">สถานะ</th>
              <th scope="col">
                <span className="sr-only">จัดการ</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.data?.items.map((it) => (
              <tr key={it.id}>
                <td data-label="กลุ่มรายการ">
                  <strong>{flagLabel(it.flag)}</strong>
                </td>
                <td data-label="รหัส (icode)" className="code-cell">
                  {it.icode}
                </td>
                <td data-label="ชื่อรายการใน HOSxP">
                  {it.his_name ?? (list.data?.his_ok ? <span className="badge badge--danger">ไม่พบรหัสนี้ใน HOSxP</span> : <span className="muted">—</span>)}
                </td>
                <td data-label="หมายเหตุ">
                  {it.note || <span className="muted">—</span>}
                  <br />
                  <span className="muted">
                    {it.updated_by ? `แก้โดย ${it.updated_by} · ` : ''}
                    {formatDateTime(it.updated_at)}
                  </span>
                </td>
                <td data-label="สถานะ">
                  <span className={`badge ${it.active ? 'badge--success' : 'badge--neutral'}`}>{it.active ? 'ใช้งาน' : 'ปิดใช้'}</span>
                </td>
                <td className="actions-cell">
                  <button type="button" className="btn btn--secondary btn--small" onClick={() => setEditing(it)} aria-label={`แก้ไขรหัส ${it.icode}`}>
                    <IconEdit /> แก้ไข
                  </button>
                  <button type="button" className="btn btn--secondary btn--small" disabled={remove.isPending} onClick={() => void onDelete(it)} aria-label={`ลบรหัส ${it.icode}`}>
                    ลบ
                  </button>
                </td>
              </tr>
            ))}
            {list.data && list.data.items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  ยังไม่มีรายการ — กด "เพิ่มรายการ" (ถ้าไม่มีรายการ ระบบจะไม่ติดธงรายการพิเศษให้เคสใดเลย)
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && list.data && <AdpEditor initial={editing} flags={list.data.flags} onClose={() => setEditing(null)} />}
    </div>
  )
}

function AdpEditor({ initial, flags, onClose }: { initial: Partial<AdpItem>; flags: AdpList['flags']; onClose: () => void }) {
  const qc = useQueryClient()
  const isNew = !initial.id
  const [flag, setFlag] = useState(initial.flag ?? flags[0]?.flag ?? '')
  const [icode, setIcode] = useState(initial.icode ?? '')
  const [note, setNote] = useState(initial.note ?? '')
  const [active, setActive] = useState(initial.active ?? true)
  const [error, setError] = useState('')
  const [looked, setLooked] = useState<{ icode: string; name: string | null } | null>(null)

  const lookup = useMutation({
    mutationFn: () => api.get<{ icode: string; name: string | null }>('adp_lookup', { t: icode.trim() }),
    onSuccess: (r) => {
      setLooked(r)
      setError('')
    },
    onError: (e) => {
      setLooked(null)
      setError(e instanceof ApiError ? e.message : 'ตรวจชื่อรายการไม่สำเร็จ')
    },
  })

  const save = useMutation({
    mutationFn: () => api.post('adp_item_save', { id: initial.id, flag, icode: icode.trim(), note: note.trim(), active }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['adp-items'] })
      toast('บันทึกรายการแล้ว')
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
      title={isNew ? 'เพิ่มรายการพิเศษ' : `แก้ไขรหัส ${initial.icode}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>
            ยกเลิก
          </button>
          <button type="submit" form="adp-form" className="btn btn--primary btn--auto" disabled={save.isPending}>
            {save.isPending ? 'กำลังบันทึก…' : 'บันทึก'}
          </button>
        </>
      }
    >
      <form id="adp-form" onSubmit={onSubmit}>
        {error && (
          <p className="alert alert--error" role="alert">
            {error}
          </p>
        )}
        <div className="field">
          <label className="field__label" htmlFor="adp-flag">
            กลุ่มรายการ
          </label>
          <select id="adp-flag" className="field__input" value={flag} onChange={(e) => setFlag(e.target.value)}>
            {flags.map((f) => (
              <option key={f.flag} value={f.flag}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="adp-icode">
            รหัสรายการ (icode ใน HOSxP)
          </label>
          <div className="field__control field__control--row">
            <input
              id="adp-icode"
              className="field__input"
              value={icode}
              maxLength={7}
              required
              inputMode="numeric"
              onChange={(e) => {
                setIcode(e.target.value)
                setLooked(null)
              }}
            />
            <button type="button" className="btn btn--secondary btn--auto btn--small" disabled={!icode.trim() || lookup.isPending} onClick={() => lookup.mutate()}>
              {lookup.isPending ? 'กำลังตรวจ…' : 'ตรวจชื่อใน HOSxP'}
            </button>
          </div>
          {looked && (
            <p className="field__hint" role="status">
              {looked.name ? `พบ: ${looked.name}` : 'ไม่พบรหัสนี้ใน HOSxP — ตรวจรหัสอีกครั้ง (บันทึกได้ แต่จะไม่มีเคสใดตรงรหัสนี้)'}
            </p>
          )}
          <p className="field__hint">1 รหัสผูกได้กลุ่มเดียว · 1 กลุ่มมีได้หลายรหัส</p>
        </div>
        <div className="field">
          <label className="field__label" htmlFor="adp-note">
            หมายเหตุ (ถ้ามี)
          </label>
          <input id="adp-note" className="field__input" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
        </div>
        <label className="check">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          ใช้งาน (ปิดไว้ = ไม่นับรหัสนี้ตอนดึงข้อมูล)
        </label>
      </form>
    </Modal>
  )
}
