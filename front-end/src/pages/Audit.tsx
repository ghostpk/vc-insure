import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Pager } from '@/components/Pager'
import { api, ApiError, type AuditRow } from '@/lib/api'
import { formatDateTime } from '@/lib/format'

const DEFAULT_PAGE_SIZE = 25
const PAGE_SIZES = [25, 50, 100]

/** ชื่อ action ที่ back-end บันทึก → ข้อความไทย (ไม่รู้จัก = โชว์ตามที่บันทึก) */
const ACTION_LABEL: Record<string, string> = {
  login: 'เข้าสู่ระบบ',
  logout: 'ออกจากระบบ',
  login_his_unavailable: 'เข้าสู่ระบบไม่ได้ (เชื่อมต่อ HIS ไม่ได้)',
  login_failed: 'ใส่รหัสผ่านผิด',
  login_denied: 'เข้าสู่ระบบไม่ได้ (ถูกล็อก/ปิดบัญชี/ไม่มีผู้ใช้)',
  password_change: 'เปลี่ยนรหัสผ่าน',
  password_change_failed: 'เปลี่ยนรหัสผ่านไม่สำเร็จ',
  user_create: 'เพิ่มผู้ใช้',
  user_update: 'แก้ผู้ใช้',
  user_unlock: 'ปลดล็อกบัญชี',
  user_cli_upsert: 'สร้าง/รีเซ็ตผู้ใช้ (บรรทัดคำสั่ง)',
  code_create: 'เพิ่มรหัส',
  code_update: 'แก้รหัส',
  login_not_listed: 'รหัสผ่านถูกแต่ยังไม่ได้เพิ่มชื่อในระบบ',
  pttype_sync: 'ดึงสิทธิจาก HIS',
  pttype_map: 'จับคู่สิทธิ',
  scheme_create: 'เพิ่มสิทธิ',
  scheme_update: 'แก้สิทธิ',
  sync_opd: 'ดึงเคส OPD จาก HOSxP',
  view_cid: 'เปิดดูเลขบัตรประชาชน',
  adp_item_save: 'บันทึกรายการพิเศษ (ADP)',
  adp_item_delete: 'ลบรายการพิเศษ (ADP)',
  rep_upload: 'อัปโหลดไฟล์ REP',
  rep_commit: 'ยืนยันบันทึกผล REP',
  rep_discard: 'ยกเลิกตัวอย่าง REP',
}

type AuditLogResponse = AuditRow[] | { items: AuditRow[]; total: number }

export function AuditPage() {
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)

  const log = useQuery({
    queryKey: ['audit', page, pageSize],
    queryFn: () => api.get<AuditLogResponse>('audit_log', { limit: pageSize, offset: page * pageSize }),
    placeholderData: (p) => p,
  })

  // รองรับทั้งรูปแบบใหม่ { items, total } และรูปแบบเดิม AuditRow[]
  const data = log.data
  const items: AuditRow[] =
    data === undefined ? [] : Array.isArray(data) ? data.slice(page * pageSize, (page + 1) * pageSize) : data.items
  const total = data === undefined ? 0 : Array.isArray(data) ? data.length : data.total

  return (
    <div className="stack stack--lg">
      <header className="section-head">
        <p className="section-head__eyebrow">ตั้งค่า</p>
        <h1>บันทึกการใช้งาน</h1>
      </header>
      <p className="muted" style={{ margin: 0 }}>
        บันทึกการทำงานในระบบ (เรียงจากล่าสุด) · รวมการเปิดดูข้อมูลผู้ป่วย (PDPA)
      </p>
      {log.isError && (
        <p className="alert alert--error" role="alert">
          {log.error instanceof ApiError ? log.error.message : 'โหลดบันทึกไม่สำเร็จ'}
        </p>
      )}
      <div className="table-wrap" aria-busy={log.isFetching}>
        <table className="data-table data-table--stack">
          <caption className="sr-only">บันทึกการใช้งานล่าสุด {total.toLocaleString('th-TH')} รายการ</caption>
          <thead>
            <tr>
              <th scope="col">เวลา</th>
              <th scope="col">ผู้ใช้</th>
              <th scope="col">การกระทำ</th>
              <th scope="col">เป้าหมาย</th>
              <th scope="col">IP</th>
            </tr>
          </thead>
          <tbody>
            {items.map((r) => (
              <tr key={r.id}>
                <td className="muted" data-label="เวลา">{formatDateTime(r.at)}</td>
                <td data-label="ผู้ใช้">{r.actor || '—'}</td>
                <td data-label="การกระทำ">{ACTION_LABEL[r.action] ?? r.action}</td>
                <td data-label="เป้าหมาย">{r.target || '—'}</td>
                <td className="muted" data-label="IP">{r.ip || '—'}</td>
              </tr>
            ))}
            {log.data && items.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">ยังไม่มีบันทึกการใช้งาน</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager
        page={page}
        pageSize={pageSize}
        total={total}
        sizes={PAGE_SIZES}
        onPage={(p) => {
          setPage(p)
          window.scrollTo?.({ top: 0 })
        }}
        onPageSize={(s) => {
          setPageSize(s)
          setPage(0)
        }}
      />
    </div>
  )
}
