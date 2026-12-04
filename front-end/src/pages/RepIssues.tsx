import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Modal } from '@/components/Modal'
import { Pager } from '@/components/Pager'
import { IconSearch } from '@/components/icons'
import { api, ApiError, type CaseStatus, type RepCaseDetail, type RepCaseRow } from '@/lib/api'
import { formatBaht, formatDate, formatDateTime } from '@/lib/format'

const PAGE = 50
type Tab = 'fix' | 'partial' | 'all' | 'resolved'
/** v = resolved: ผลเดิมที่แก้แล้วส่งใหม่ (ได้ REP ใหม่ของ TRAN_ID เดิมแล้ว) — แท็บอื่นแสดงเฉพาะผลปัจจุบัน */
const TABS: { id: Tab; label: string; status: string; v?: 'resolved' }[] = [
  { id: 'fix', label: 'ต้องแก้ไข', status: 'error,denied' },
  { id: 'partial', label: 'มีรายการจ่าย 0', status: 'partial' },
  { id: 'all', label: 'ทั้งหมด', status: 'error,denied,partial,passed' },
  { id: 'resolved', label: 'แก้แล้วส่งใหม่', status: 'error,denied,partial', v: 'resolved' },
]
const STATUS: Record<CaseStatus, { label: string; badge: string }> = {
  error: { label: 'ติดรหัส C', badge: 'badge--danger' },
  denied: { label: 'ถูก DENY', badge: 'badge--danger' },
  partial: { label: 'จ่าย 0 บางรายการ', badge: 'badge--admin' },
  passed: { label: 'ผ่าน', badge: 'badge--success' },
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value)
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms)
    return () => clearTimeout(t)
  }, [value, ms])
  return v
}

export function RepIssuesPage() {
  const [tab, setTab] = useState<Tab>('fix')
  const [text, setText] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(PAGE)
  const [openId, setOpenId] = useState<number | null>(null)
  const search = useDebounced(text.trim(), 300)
  const { status, v } = TABS.find((t) => t.id === tab)!

  const list = useQuery({
    queryKey: ['rep-cases', status, v ?? 'current', search, page, pageSize],
    queryFn: () =>
      api.get<{ items: RepCaseRow[]; total: number }>('rep_cases', { t: status, v, q: search, limit: pageSize, offset: page * pageSize }),
    placeholderData: (p) => p,
  })
  const total = list.data?.total ?? 0

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">งานเคลม</p>
        <h1>เคสที่ติดจาก REP</h1>
      </header>

      <p className="notice" role="note">
        เรียงตามกำหนดตัดสินใจก่อน (เคส D001 ของระบบ OSR ต้องตัดสินใจภายใน 10 วัน) แล้วตามวันรับบริการล่าสุด · กดแถวเพื่อดูรายการ DENY / จ่าย 0 พร้อมความหมายและวิธีแก้
        · เคสที่แก้แล้วส่งใหม่ (TRAN_ID เดิมได้ REP ใหม่) ย้ายไปแท็บ "แก้แล้วส่งใหม่" และนับเฉพาะผลล่าสุด
      </p>

      <section className="toolbar" aria-label="ค้นหาและกรอง">
        <div className="role-tabs" role="group" aria-label="กลุ่มเคส">
          {TABS.map((t) => (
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
            </button>
          ))}
        </div>
        <div className="toolbar__search field__control">
          <label htmlFor="case-search" className="sr-only">
            ค้นหา TRAN_ID, HN, AN หรือรหัส
          </label>
          <input
            id="case-search"
            type="search"
            className="field__input"
            placeholder="TRAN_ID, HN, AN หรือรหัส"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setPage(0)
            }}
          />
        </div>
      </section>

      {list.isError && (
        <p className="alert alert--error" role="alert">
          {list.error instanceof ApiError ? list.error.message : 'โหลดรายการไม่สำเร็จ'}
        </p>
      )}

      {list.data && list.data.items.length === 0 ? (
        <div className="empty-card">
          <span className="empty-card__icon">
            <IconSearch />
          </span>
          <h2 className="empty-card__title">ไม่พบเคส</h2>
          <p>
            {search
              ? 'ลองเปลี่ยนคำค้น'
              : tab === 'resolved'
                ? 'ยังไม่มีเคสที่แก้แล้วส่งใหม่ — เมื่ออัปโหลด REP รอบใหม่ที่มี TRAN_ID เดิม ผลเดิมจะย้ายมาที่นี่'
                : 'ยังไม่มีเคสในกลุ่มนี้ — อัปโหลดไฟล์ REP ที่เมนู "อัปโหลดไฟล์ REP"'}
          </p>
        </div>
      ) : (
        <div className="table-wrap" aria-busy={list.isFetching}>
          <table className="data-table data-table--stack">
            <caption className="sr-only">เคสจาก REP {total.toLocaleString('th-TH')} รายการ</caption>
            <thead>
              <tr>
                <th scope="col">เคส</th>
                <th scope="col">รับบริการ</th>
                <th scope="col">สถานะ / รหัส</th>
                <th scope="col">ความหมาย</th>
                <th scope="col">สิทธิ / กองทุน</th>
                <th scope="col" className="num">เรียกเก็บ</th>
                <th scope="col" className="num">ชดเชย</th>
              </tr>
            </thead>
            <tbody>
              {list.data?.items.map((c) => (
                <tr key={c.id} className="row-click">
                  <td>
                    <button type="button" className="linklike" onClick={() => setOpenId(c.id)} aria-label={`ดูรายละเอียดเคส ${c.tran_id}`}>
                      <strong>{c.tran_id}</strong>
                    </button>
                    <br />
                    <span className="muted">HN {c.hn}{c.an ? ` · AN ${c.an}` : ''}</span>
                  </td>
                  <td data-label="รับบริการ">{formatDateTime(c.service_dt)}</td>
                  <td data-label="สถานะ / รหัส">
                    <span className={`badge ${STATUS[c.status].badge}`}>{STATUS[c.status].label}</span>
                    {(c.prev_count ?? 0) > 0 && <span className="badge badge--neutral">ส่งครั้งที่ {(c.prev_count ?? 0) + 1}</span>}
                    <br />
                    <span className="muted">REP {c.rep_no}</span>{' '}
                    <strong>{c.error_code && c.error_code !== '-' ? c.error_code : ''}</strong>
                    {c.item_count > 0 && <span className="muted"> {c.item_count} รายการ</span>}
                    {c.new_rep_no && (
                      <>
                        <br />
                        <span>
                          → ส่งใหม่ได้ REP {c.new_rep_no}{' '}
                          {c.new_status && <span className={`badge ${STATUS[c.new_status].badge}`}>{STATUS[c.new_status].label}</span>}
                          {c.new_error_code && c.new_error_code !== '-' ? <strong> {c.new_error_code}</strong> : null}
                        </span>
                      </>
                    )}
                    {c.osr_deadline && !c.new_rep_no && (
                      <>
                        <br />
                        <span className="badge badge--danger">ตัดสินใจภายใน {formatDate(c.osr_deadline)}</span>
                      </>
                    )}
                  </td>
                  <td data-label="ความหมาย">{c.error_desc ?? c.remark ?? <span className="muted">—</span>}</td>
                  <td data-label="สิทธิ / กองทุน">
                    {c.scheme_main || '—'} <span className="muted">{c.fund_main}</span>
                  </td>
                  <td data-label="เรียกเก็บ" className="num">{formatBaht(c.claim_amount)}</td>
                  <td data-label="ชดเชย" className="num">{formatBaht(c.paid_amount)}</td>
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

      {openId !== null && <CaseModal id={openId} onClose={() => setOpenId(null)} />}
    </div>
  )
}

function CaseModal({ id, onClose }: { id: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ['rep-case', id], queryFn: () => api.get<RepCaseDetail>('rep_case', { t: id }) })
  const c = q.data?.case
  return (
    <Modal
      title={c ? `เคส ${c.tran_id}` : 'รายละเอียดเคส'}
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn btn--secondary btn--auto" onClick={onClose}>
          ปิด
        </button>
      }
    >
      {q.isError && (
        <p className="alert alert--error" role="alert">
          {q.error instanceof ApiError ? q.error.message : 'โหลดไม่สำเร็จ'}
        </p>
      )}
      {c && (
        <>
          <dl className="kv">
            <dt>HN / AN</dt>
            <dd>{c.hn}{c.an ? ` / ${c.an}` : ''}</dd>
            <dt>SEQ NO (VN)</dt>
            <dd>{c.seq_no || '—'}</dd>
            <dt>รับบริการ</dt>
            <dd>{formatDateTime(c.service_dt)}</dd>
            <dt>สิทธิ / กองทุน</dt>
            <dd>{c.scheme_main || '—'} · {c.fund_main || '—'}</dd>
            <dt>เรียกเก็บ / ชดเชย</dt>
            <dd>{formatBaht(c.claim_amount)} / {formatBaht(c.paid_amount)} บาท</dd>
            <dt>Error Code</dt>
            <dd>{c.error_code || '-'}</dd>
          </dl>
          {c.error_desc && (
            <div className="notice">
              <strong>{c.error_code}: {c.error_desc}</strong>
              {c.error_fix && <p style={{ margin: '6px 0 0' }}>วิธีแก้: {c.error_fix}</p>}
            </div>
          )}
          {c.remark && <p><strong>หมายเหตุ:</strong> {c.remark}</p>}
          {q.data?.history && q.data.history.length > 1 && (
            <>
              <h3>การส่ง TRAN_ID นี้ ({q.data.history.length} ครั้ง)</h3>
              <ol className="rep-history__list" aria-label="ผล REP ทุกครั้งของ TRAN_ID นี้ ใหม่สุดก่อน">
                {q.data.history.map((h) => (
                  <li key={h.id} aria-current={h.id === c.id ? 'true' : undefined}>
                    <span>
                      REP {h.rep_no}
                      {h.rep_date ? <span className="muted"> · ส่ง {formatDate(h.rep_date)}</span> : null}
                    </span>
                    <span className={`badge ${STATUS[h.status].badge}`}>{STATUS[h.status].label}</span>
                    {h.error_code && h.error_code !== '-' && <strong>{h.error_code}</strong>}
                    <span className="muted">
                      ชดเชย {formatBaht(h.paid_amount)} จากเรียกเก็บ {formatBaht(h.claim_amount)} บาท
                    </span>
                    {h.current ? <span className="badge badge--success">ผลล่าสุด</span> : <span className="muted">ส่งใหม่แล้ว</span>}
                    {h.id === c.id && <span className="muted">(กำลังดู)</span>}
                  </li>
                ))}
              </ol>
            </>
          )}
          <h3>รายการ</h3>
          <div className="table-wrap">
            <table className="data-table data-table--stack">
              <caption className="sr-only">รายการ DENY / จ่าย 0 ของเคส</caption>
              <thead>
                <tr>
                  <th scope="col">ชนิด</th>
                  <th scope="col">รหัสเบิก / TMT</th>
                  <th scope="col">รหัส / เหตุผล</th>
                  <th scope="col">จำนวน</th>
                </tr>
              </thead>
              <tbody>
                {q.data?.items.map((i, k) => (
                  <tr key={k}>
                    <td><span className={`badge ${i.kind === 'DENY' ? 'badge--danger' : 'badge--neutral'}`}>{i.kind === 'DENY' ? 'DENY' : i.kind === 'ZERO' ? 'จ่าย 0' : 'ยา'}</span></td>
                    <td data-label="รหัสเบิก">{i.claim_code}{i.tmt ? ` / ${i.tmt}` : ''}<br /><span className="muted">{i.fund}</span></td>
                    <td data-label="รหัส / เหตุผล">
                      {i.deny_code && <strong>{i.deny_code}</strong>} {i.deny_desc ?? i.reason ?? ''}
                      {i.deny_code && !i.deny_desc && <span className="muted"> ยังไม่มีคำอธิบาย</span>}
                      {i.deny_fix && <><br /><span className="muted">วิธีแก้: {i.deny_fix}</span></>}
                    </td>
                    <td data-label="จำนวน">{i.qty_claim}{i.kind === 'ZERO' ? ` → ${i.qty_paid}` : ''}</td>
                  </tr>
                ))}
                {q.data?.items.length === 0 && (
                  <tr>
                    <td colSpan={4} className="muted">ไม่มีรายการย่อย</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  )
}
