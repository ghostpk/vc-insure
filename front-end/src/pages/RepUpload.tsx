import { useRef, useState, type DragEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { IconUpload } from '@/components/icons'
import { confirmAction, toast } from '@/lib/alert'
import { RepMatchBanner } from '@/components/RepMatchBanner'
import { api, ApiError, type RepCodeInfo, type RepFile, type RepPreview } from '@/lib/api'
import { formatBaht, formatDate, formatDateTime } from '@/lib/format'

const GROUP_ORDER = ['HC', 'AE', 'INST', 'IP', 'DMIS', 'PP', 'DRUG']

type BatchItem = {
  key: string
  filename: string
  state: 'queued' | 'uploading' | 'ready' | 'committing' | 'committed' | 'error'
  preview?: RepPreview
  error?: string
  committedCases?: number
}

export function RepUploadPage() {
  const qc = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const [drag, setDrag] = useState(false)
  const [preview, setPreview] = useState<RepPreview | null>(null)
  const [ack, setAck] = useState(false)
  const [error, setError] = useState('')
  const [batch, setBatch] = useState<BatchItem[]>([])
  const [batchBusy, setBatchBusy] = useState(false)

  const files = useQuery({ queryKey: ['rep-files'], queryFn: () => api.get<RepFile[]>('rep_files', { limit: 50 }) })

  async function invalidateAfterCommit() {
    await qc.invalidateQueries({ queryKey: ['rep-files'] })
    await qc.invalidateQueries({ queryKey: ['fund-summary'] })
    await qc.invalidateQueries({ queryKey: ['rep-cases'] })
    await qc.invalidateQueries({ queryKey: ['match-status'] })
  }

  const upload = useMutation({
    mutationFn: (f: File) => api.upload<RepPreview>('rep_upload', f),
    onMutate: () => {
      setError('')
      setPreview(null)
      setAck(false)
    },
    onSuccess: async (p) => {
      setPreview(p)
      await qc.invalidateQueries({ queryKey: ['rep-files'] })
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'อัปโหลดไม่สำเร็จ กรุณาลองใหม่'),
  })

  const commit = useMutation({
    mutationFn: (p: RepPreview) => api.post<{ cases: number }>('rep_commit', { id: p.id, ack_mismatch: ack }),
    onSuccess: async (r, p) => {
      toast(`บันทึกผล REP เรียบร้อย ${r.cases} เคส`)
      setPreview(null)
      setBatch((cur) =>
        cur.map((it) => (it.preview?.id === p.id ? { ...it, state: 'committed', committedCases: r.cases } : it)),
      )
      await invalidateAfterCommit()
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'บันทึกไม่สำเร็จ กรุณาลองใหม่'),
  })

  const discard = useMutation({
    mutationFn: (id: number) => api.post('rep_discard', { id }),
    onSuccess: async (_r, id) => {
      setPreview((cur) => (cur?.id === id ? null : cur))
      setBatch((cur) => cur.filter((it) => it.preview?.id !== id))
      await qc.invalidateQueries({ queryKey: ['rep-files'] })
    },
  })

  const openPreview = useMutation({
    mutationFn: (id: number) => api.get<RepPreview>('rep_preview', { t: id }),
    onMutate: () => setError(''),
    onSuccess: (p) => {
      setPreview(p)
      setAck(false)
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : 'เปิดตัวอย่างไม่สำเร็จ'),
  })

  async function uploadMany(list: File[]) {
    const stamp = Date.now()
    const items: BatchItem[] = list.map((f, i) => ({
      key: `${stamp}-${i}-${f.name}`,
      filename: f.name,
      state: 'queued',
    }))
    setError('')
    setPreview(null)
    setAck(false)
    setBatch(items)
    setBatchBusy(true)

    let okCount = 0
    let failCount = 0
    let firstPreview: RepPreview | null = null

    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      const key = items[i].key
      setBatch((cur) => cur.map((it) => (it.key === key ? { ...it, state: 'uploading' } : it)))
      try {
        const p = await api.upload<RepPreview>('rep_upload', f)
        okCount++
        if (!firstPreview) firstPreview = p
        setBatch((cur) => cur.map((it) => (it.key === key ? { ...it, state: 'ready', preview: p } : it)))
      } catch (e) {
        failCount++
        const msg = e instanceof ApiError ? e.message : 'อัปโหลดไม่สำเร็จ กรุณาลองใหม่'
        setBatch((cur) => cur.map((it) => (it.key === key ? { ...it, state: 'error', error: msg } : it)))
      }
    }

    setBatchBusy(false)
    await qc.invalidateQueries({ queryKey: ['rep-files'] })
    if (firstPreview) {
      setPreview(firstPreview)
      setAck(false)
    }
    if (failCount === 0) {
      toast(`อ่านไฟล์ REP สำเร็จทั้งหมด ${okCount} ไฟล์ — ตรวจแล้วกดยืนยันบันทึกได้`)
    } else if (okCount > 0) {
      toast(`อ่านไฟล์สำเร็จ ${okCount} ไฟล์ · ไม่ผ่าน ${failCount} ไฟล์`)
    }
  }

  async function commitAllReady() {
    const targets = batch.filter((it) => it.state === 'ready' && it.preview && it.preview.checks.reconciled)
    if (targets.length === 0) return
    setError('')
    setBatchBusy(true)

    let okFiles = 0
    let okCases = 0
    let failFiles = 0

    for (const item of targets) {
      const p = item.preview!
      setBatch((cur) => cur.map((it) => (it.key === item.key ? { ...it, state: 'committing' } : it)))
      try {
        const r = await api.post<{ cases: number }>('rep_commit', { id: p.id, ack_mismatch: false })
        okFiles++
        okCases += r.cases
        setBatch((cur) =>
          cur.map((it) => (it.key === item.key ? { ...it, state: 'committed', committedCases: r.cases } : it)),
        )
        setPreview((cur) => (cur?.id === p.id ? null : cur))
      } catch (e) {
        failFiles++
        const msg = e instanceof ApiError ? e.message : 'บันทึกไม่สำเร็จ'
        setBatch((cur) => cur.map((it) => (it.key === item.key ? { ...it, state: 'error', error: msg } : it)))
      }
    }

    setBatchBusy(false)
    await invalidateAfterCommit()
    if (okFiles > 0) {
      toast(
        failFiles === 0
          ? `บันทึกผล REP เรียบร้อย ${okFiles} ไฟล์ (${okCases.toLocaleString('th-TH')} เคส)`
          : `บันทึกแล้ว ${okFiles} ไฟล์ (${okCases.toLocaleString('th-TH')} เคส) · ไม่สำเร็จ ${failFiles} ไฟล์`,
      )
    }
  }

  function pick(list: FileList | null) {
    const picked = list ? Array.from(list) : []
    if (picked.length === 1) {
      setBatch([])
      upload.mutate(picked[0])
    } else if (picked.length > 1) {
      void uploadMany(picked)
    }
    if (input.current) input.current.value = ''
  }

  function onDrop(e: DragEvent) {
    e.preventDefault()
    setDrag(false)
    pick(e.dataTransfer.files)
  }

  async function onDiscard(p: RepPreview) {
    if (await confirmAction('ยกเลิกตัวอย่าง', `ทิ้งผลการอ่านไฟล์ ${p.filename} โดยไม่บันทึก?`, 'ยกเลิกตัวอย่าง')) discard.mutate(p.id)
  }

  const isUploading = upload.isPending || batchBusy
  const uploadDone = batch.filter((it) => it.state !== 'queued' && it.state !== 'uploading').length
  const readyReconciled = batch.filter((it) => it.state === 'ready' && it.preview?.checks.reconciled)
  const readyMismatch = batch.filter((it) => it.state === 'ready' && it.preview && !it.preview.checks.reconciled)
  const readyCases = readyReconciled.reduce((sum, it) => sum + (it.preview?.counts.total ?? 0), 0)
  const blocked = preview !== null && !preview.checks.reconciled && !ack

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">งานเคลม</p>
        <h1>อัปโหลดไฟล์ REP</h1>
      </header>

      <p className="notice" role="note">
        ไฟล์ตอบกลับจาก e-Claim ของ สปสช. (<strong>.xls</strong> ชื่อแบบ <code>eclaim_10741_OP_….xls</code>) — ระบบอ่านแล้วแสดง<strong>ตัวอย่าง</strong>ให้ตรวจก่อน
        ยืนยันถึงจะบันทึก · ไฟล์ซ้ำและ REP เลขเดิมอัปโหลดซ้ำไม่ได้ · ไฟล์มีชื่อและเลขบัตรผู้ป่วย ระบบเก็บไว้ในที่ปิดไม่ให้เปิดผ่านเว็บ และไม่เก็บชื่อลงฐานข้อมูล
      </p>

      <ol className="steps" aria-label="ขั้นตอนการอัปโหลด REP">
        <li className={`step${preview ? ' step--done' : ' step--active'}`}>
          <span className="step__num" aria-hidden="true">{preview ? '✓' : '1'}</span>
          <span>เลือกไฟล์ .xls จาก e-Claim</span>
        </li>
        <li className={`step${preview ? ' step--active' : ''}`}>
          <span className="step__num" aria-hidden="true">2</span>
          <span>ตรวจตัวอย่างเทียบ Summary</span>
        </li>
        <li className="step">
          <span className="step__num" aria-hidden="true">3</span>
          <span>ยืนยันบันทึกเข้าระบบ</span>
        </li>
      </ol>

      <section
        className={`dropzone${drag ? ' dropzone--on' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={onDrop}
        aria-busy={isUploading}
      >
        <span className="dropzone__icon" aria-hidden="true">
          <IconUpload />
        </span>
        <p className="dropzone__title">
          {batchBusy
            ? `กำลังประมวลผล ${Math.min(uploadDone + 1, batch.length)}/${batch.length} ไฟล์…`
            : upload.isPending
              ? 'กำลังอ่านไฟล์…'
              : 'ลากไฟล์ .xls มาวางที่นี่ (เลือกได้หลายไฟล์พร้อมกัน)'}
        </p>
        <p className="muted" style={{ margin: 0 }}>หรือ</p>
        <button type="button" className="btn btn--primary btn--auto" disabled={isUploading} onClick={() => input.current?.click()}>
          เลือกไฟล์ REP
        </button>
        <span className="dropzone__meta">รองรับ .xls หลายไฟล์พร้อมกัน · อ่านตัวอย่างก่อนบันทึกทุกครั้ง · กันไฟล์ซ้ำอัตโนมัติ</span>
        <input
          ref={input}
          type="file"
          multiple
          accept=".xls,application/vnd.ms-excel"
          className="sr-only"
          aria-label="เลือกไฟล์ REP (.xls)"
          onChange={(e) => pick(e.target.files)}
        />
      </section>

      {error && (
        <p className="alert alert--error" role="alert">
          {error}
        </p>
      )}

      <RepMatchBanner />

      {batch.length > 0 && (
        <section className="card" aria-labelledby="h-batch">
          <div className="section-head" style={{ marginBottom: '0.75rem' }}>
            <div>
              <h2 id="h-batch" style={{ margin: 0 }}>
                รายการอัปโหลดหลายไฟล์ ({batch.length} ไฟล์)
              </h2>
              <p className="muted" style={{ margin: '0.25rem 0 0' }}>
                พร้อมบันทึก {readyReconciled.length} ไฟล์ ({readyCases.toLocaleString('th-TH')} เคส)
                {readyMismatch.length > 0 ? ` · ยอดไม่ตรง Summary ${readyMismatch.length} ไฟล์ (ต้องเปิดดูตัวอย่างและยืนยันทีละไฟล์)` : ''}
              </p>
            </div>
            <div className="actions-row" style={{ margin: 0 }}>
              {readyReconciled.length > 0 && (
                <button
                  type="button"
                  className="btn btn--primary btn--auto"
                  disabled={batchBusy || commit.isPending}
                  onClick={() => void commitAllReady()}
                >
                  {batchBusy ? 'กำลังบันทึก…' : `ยืนยันบันทึกทั้งหมด (${readyReconciled.length} ไฟล์)`}
                </button>
              )}
              <button
                type="button"
                className="btn btn--secondary btn--auto"
                disabled={batchBusy || commit.isPending}
                onClick={() => setBatch([])}
              >
                ปิดรายการ
              </button>
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table data-table--stack">
              <caption className="sr-only">สถานะการอัปโหลดหลายไฟล์</caption>
              <thead>
                <tr>
                  <th scope="col">ไฟล์</th>
                  <th scope="col">เคส</th>
                  <th scope="col" className="num">ชดเชย</th>
                  <th scope="col">สถานะ</th>
                  <th scope="col">
                    <span className="sr-only">การทำงาน</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {batch.map((item) => {
                  const p = item.preview
                  const active = p && preview?.id === p.id
                  return (
                    <tr key={item.key}>
                      <td>
                        <span className="file-name">{item.filename}</span>
                        {p && (
                          <>
                            <br />
                            <span className="muted">
                              {p.meta.case_type || '—'} · REP {p.summary.map((s) => s.rep_no).join(', ') || '—'}
                            </span>
                          </>
                        )}
                      </td>
                      <td data-label="เคส">
                        {p ? (
                          <>
                            {p.counts.total.toLocaleString('th-TH')}
                            <span className="muted"> (ไม่ผ่าน {p.counts.failed})</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="ชดเชย" className="num">
                        {p ? formatBaht(p.totals.paid) : '—'}
                      </td>
                      <td data-label="สถานะ">
                        {item.state === 'queued' && <span className="muted">รออ่าน…</span>}
                        {item.state === 'uploading' && <span className="muted">กำลังอ่านไฟล์…</span>}
                        {item.state === 'committing' && <span className="muted">กำลังบันทึก…</span>}
                        {item.state === 'ready' && p?.checks.reconciled && (
                          <span className="badge badge--success">ตรง Summary · พร้อมบันทึก</span>
                        )}
                        {item.state === 'ready' && p && !p.checks.reconciled && (
                          <span className="badge badge--admin">ยอดไม่ตรง Summary</span>
                        )}
                        {item.state === 'committed' && (
                          <span className="badge badge--success">
                            บันทึกแล้ว ({(item.committedCases ?? p?.counts.total ?? 0).toLocaleString('th-TH')} เคส)
                          </span>
                        )}
                        {item.state === 'error' && <span style={{ color: 'var(--color-error)' }}>{item.error}</span>}
                      </td>
                      <td className="actions-cell">
                        {item.state === 'ready' && p && (
                          <div className="actions-row" style={{ margin: 0, justifyContent: 'flex-end' }}>
                            <button
                              type="button"
                              className={`btn btn--small ${active ? 'btn--primary' : 'btn--secondary'}`}
                              disabled={batchBusy}
                              onClick={() => {
                                setPreview(p)
                                setAck(false)
                              }}
                            >
                              {active ? 'กำลังดู' : 'ดูตัวอย่าง'}
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--small"
                              disabled={batchBusy || discard.isPending}
                              onClick={() => void onDiscard(p)}
                            >
                              ยกเลิก
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {preview && (
        <PreviewCard
          p={preview}
          ack={ack}
          onAck={setAck}
          blocked={blocked}
          busy={commit.isPending}
          onCommit={() => commit.mutate(preview)}
          onDiscard={() => onDiscard(preview)}
        />
      )}

      <section aria-labelledby="h-files">
        <h2 id="h-files">ไฟล์ที่อัปโหลดแล้ว</h2>
        <div className="table-wrap">
          <table className="data-table data-table--stack">
            <caption className="sr-only">ไฟล์ REP ที่อัปโหลด</caption>
            <thead>
              <tr>
                <th scope="col">ไฟล์</th>
                <th scope="col">วันส่ง</th>
                <th scope="col">เคส</th>
                <th scope="col">เรียกเก็บ</th>
                <th scope="col">ชดเชย</th>
                <th scope="col">สถานะ</th>
                <th scope="col">
                  <span className="sr-only">การทำงาน</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {files.data?.map((f) => (
                <tr key={f.id}>
                  <td>
                    <strong>{f.case_type || '—'}</strong> <span className="muted">REP {f.rep_no || '—'}</span>
                    <br />
                    <span className="muted file-name">{f.filename}</span>
                  </td>
                  <td data-label="วันส่ง">{formatDate(f.send_date)}</td>
                  <td data-label="เคส">
                    {f.case_count.toLocaleString('th-TH')}
                    <span className="muted"> (ไม่ผ่าน {f.fail_count})</span>
                  </td>
                  <td data-label="เรียกเก็บ" className="num">{formatBaht(f.total_claim)}</td>
                  <td data-label="ชดเชย" className="num">{formatBaht(f.total_paid)}</td>
                  <td data-label="สถานะ">
                    {f.status === 'committed' ? (
                      <span className="badge badge--success">บันทึกแล้ว</span>
                    ) : (
                      <span className="badge badge--admin">รอยืนยัน</span>
                    )}
                    <br />
                    <span className="muted">{formatDateTime(f.committed_at ?? f.uploaded_at)} · {f.uploaded_by}</span>
                  </td>
                  <td className="actions-cell">
                    {f.status === 'preview' && (
                      <button type="button" className="btn btn--secondary btn--small" onClick={() => openPreview.mutate(f.id)}>
                        เปิดตัวอย่าง
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {files.data?.length === 0 && (
                <tr>
                  <td colSpan={7} className="muted">ยังไม่มีไฟล์ — อัปโหลดไฟล์แรกด้านบน</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}

function PreviewCard({
  p,
  ack,
  onAck,
  blocked,
  busy,
  onCommit,
  onDiscard,
}: {
  p: RepPreview
  ack: boolean
  onAck: (v: boolean) => void
  blocked: boolean
  busy: boolean
  onCommit: () => void
  onDiscard: () => void
}) {
  const groups = GROUP_ORDER.filter((g) => p.groups[g] && (p.groups[g].claim !== 0 || p.groups[g].paid !== 0))
  return (
    <section className="card" aria-labelledby="h-preview">
      <h2 id="h-preview">ตัวอย่างก่อนบันทึก</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        {p.filename} · {p.meta.case_type || '—'} · วันส่ง {formatDate(p.meta.send_date)} · หน่วยบริการ {p.meta.hcode || '—'}
      </p>

      <div className="stat-grid">
        <div className="stat stat--primary">
          <p className="stat__label">เคสทั้งหมด</p>
          <p className="stat__value">{p.counts.total.toLocaleString('th-TH')}</p>
          <p className="stat__hint">ผ่าน {p.counts.passed} · ไม่ผ่าน {p.counts.failed}</p>
        </div>
        <div className="stat stat--success">
          <p className="stat__label">ชดเชย (เคสที่ผ่าน)</p>
          <p className="stat__value">{formatBaht(p.totals.paid)}</p>
          <p className="stat__hint">บาท</p>
        </div>
        <div className="stat">
          <p className="stat__label">เรียกเก็บรวม</p>
          <p className="stat__value">{formatBaht(p.totals.claim_all)}</p>
          <p className="stat__hint">รวมเคสที่ไม่ผ่าน</p>
        </div>
        <div className={`stat ${p.class_counts.c + p.class_counts.deny + p.class_counts.other > 0 ? 'stat--danger' : 'stat--success'}`}>
          <p className="stat__label">ติดรหัส</p>
          <p className="stat__value">{p.class_counts.c + p.class_counts.deny + p.class_counts.other}</p>
          <p className="stat__hint">C {p.class_counts.c} · DENY {p.class_counts.deny}{p.class_counts.other ? ` · อื่นๆ ${p.class_counts.other}` : ''}</p>
        </div>
      </div>

      <h3>ตรวจเทียบกับชีต Summary</h3>
      <ul className="check-list">
        {p.checks.per_rep.map((r) => (
          <li key={r.rep_no} className={r.count_ok && r.paid_ok ? 'check-list__ok' : 'check-list__bad'}>
            <strong>{r.count_ok && r.paid_ok ? '✓ ตรงกัน' : '✗ ไม่ตรง'}</strong> REP {r.rep_no}:{' '}
            {r.sheet ? (
              <>
                เคส {r.detail.total}/{r.sheet.total} · ผ่าน {r.detail.passed}/{r.sheet.passed} · ไม่ผ่าน {r.detail.failed}/{r.sheet.failed} · ชดเชย{' '}
                {formatBaht(r.detail.paid)} / {formatBaht(r.sheet.paid)}
              </>
            ) : (
              'ไม่มีแถวสรุปของ REP นี้ในชีต Summary'
            )}
          </li>
        ))}
      </ul>

      {groups.length > 0 && (
        <>
          <h3>แยกตามกลุ่มกองทุน (ตามชีต Summary)</h3>
          <div className="table-wrap">
            <table className="data-table">
              <caption className="sr-only">ยอดรายกลุ่มกองทุน</caption>
              <thead>
                <tr>
                  <th scope="col">กลุ่มกองทุน</th>
                  <th scope="col" className="num">เรียกเก็บ</th>
                  <th scope="col" className="num">ชดเชย</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g}>
                    <th scope="row">{g}</th>
                    <td className="num">{formatBaht(p.groups[g].claim)}</td>
                    <td className="num">{formatBaht(p.groups[g].paid)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {p.error_codes.length + p.deny_codes.length > 0 && (
        <>
          <h3>รหัสที่ติด</h3>
          <CodeTable rows={p.error_codes} kind="รหัส C / อื่นๆ" />
          <CodeTable rows={p.deny_codes} kind="DENY (ระดับรายการ)" />
        </>
      )}

      {p.warnings.length > 0 && (
        <div className="alert alert--warn" role="status">
          <strong>ข้อควรรู้</strong>
          <ul>
            {p.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {!p.checks.reconciled && (
        <label className="check">
          <input type="checkbox" checked={ack} onChange={(e) => onAck(e.target.checked)} /> รับทราบว่ายอดไม่ตรงกับชีต Summary และต้องการบันทึกต่อ
        </label>
      )}

      <div className="actions-row">
        <button type="button" className="btn btn--primary btn--auto" disabled={blocked || busy} onClick={onCommit}>
          {busy ? 'กำลังบันทึก…' : `ยืนยันบันทึก ${p.counts.total} เคส`}
        </button>
        <button type="button" className="btn btn--secondary btn--auto" disabled={busy} onClick={onDiscard}>
          ยกเลิก
        </button>
      </div>
    </section>
  )
}

function CodeTable({ rows, kind }: { rows: RepCodeInfo[]; kind: string }) {
  if (rows.length === 0) return null
  return (
    <div className="table-wrap">
      <table className="data-table data-table--stack">
        <caption className="sr-only">{kind}</caption>
        <thead>
          <tr>
            <th scope="col">{kind}</th>
            <th scope="col">จำนวน</th>
            <th scope="col">ความหมาย</th>
            <th scope="col">วิธีแก้</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.code}>
              <td>
                <strong>{r.code}</strong>
              </td>
              <td data-label="จำนวน">{r.count}</td>
              <td data-label="ความหมาย">{r.description || <span className="muted">ยังไม่มีคำอธิบาย</span>}</td>
              <td data-label="วิธีแก้">{r.fix || <span className="muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
