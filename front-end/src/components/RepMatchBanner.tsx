import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { api, ApiError, type MatchStatus, type SyncForRepResult } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { hasRole } from '@/lib/roles'
import { formatDate } from '@/lib/format'

const MAX_ROUNDS = 30

/**
 * ผล REP ที่ยังไม่ได้ "ชน" กับเคส — บอกสาเหตุที่เป็นไปได้ และดึงเคสของวันที่ใน REP จาก HOSxP ให้ในคลิกเดียว
 * (สาเหตุที่พบบ่อย: ยังไม่ได้ดึงเคสของวันที่ใน REP · สิทธิของ visit นั้นยังไม่ได้ตั้ง "ติดตามเบิก")
 * ไม่มีผลค้าง = ไม่แสดงอะไร
 */
export function RepMatchBanner() {
  const { user } = useAuth()
  const isAdmin = hasRole(user?.role, 'admin')
  const isLead = hasRole(user?.role, 'lead')
  const qc = useQueryClient()
  const [progress, setProgress] = useState('')

  const status = useQuery({ queryKey: ['match-status'], queryFn: () => api.get<MatchStatus>('match_status') })

  const pull = useMutation({
    mutationFn: async () => {
      let rounds = 0
      let doneDays = 0
      let left = 1
      while (left > 0 && rounds < MAX_ROUNDS) {
        const r = await api.post<SyncForRepResult>('sync_for_rep')
        if (r.skipped) throw new ApiError('มีการดึงข้อมูลจาก HOSxP อยู่ในขณะนี้ — รอสักครู่แล้วกดอีกครั้ง', 409)
        doneDays += r.dates_done
        left = r.dates_left
        rounds += 1
        setProgress(`ดึงแล้ว ${doneDays} วัน${left > 0 ? ` · เหลือ ${left} วัน…` : ''}`)
        if (r.dates_done === 0) break
      }
    },
    onSettled: async () => {
      setProgress('')
      await qc.invalidateQueries({ queryKey: ['match-status'] })
      await qc.invalidateQueries({ queryKey: ['cases'] })
      await qc.invalidateQueries({ queryKey: ['rep-cases'] })
    },
  })

  // จับคู่ใหม่ด้วยข้อมูลที่มีอยู่ (ไม่ดึงจาก HOSxP) — หัวหน้างานขึ้นไป
  const rematch = useMutation({
    mutationFn: () => api.post('match_run'),
    onSettled: async () => {
      await qc.invalidateQueries({ queryKey: ['match-status'] })
      await qc.invalidateQueries({ queryKey: ['cases'] })
      await qc.invalidateQueries({ queryKey: ['rep-cases'] })
    },
  })

  const d = status.data
  if (!d) return null
  const hasUnmatched = d.unmatched > 0
  if (!hasUnmatched && !d.pid.warn) return null

  const notPulled = d.dates.filter((x) => x.cases_pulled === 0)
  const untracked = d.pttypes.filter((p) => !p.tracked)
  const fmtDays = (list: { d: string }[]) =>
    list.slice(0, 6).map((x) => formatDate(x.d)).join(', ') + (list.length > 6 ? ` และอีก ${list.length - 6} วัน` : '')

  return (
    <section className="alert alert--warn" aria-label="ผล REP ที่ยังไม่ได้ชนกับเคส">
      <strong>
        {hasUnmatched
          ? `ผล REP ที่ยังไม่ได้ชนกับเคสจาก HOSxP: ${d.unmatched.toLocaleString('th-TH')} จาก ${d.results.toLocaleString('th-TH')} รายการ`
          : 'ตรวจพบความผิดปกติของการจับคู่ด้วยเลขบัตร'}
      </strong>
      <ul>
        {d.pid.differ > d.pid.equal && (
          <li>
            เลขบัตรของ REP ไม่ตรงกับ HOSxP ในเคสที่ชนด้วย vn แล้ว {d.pid.differ.toLocaleString('th-TH')} จาก {d.pid.pairs.toLocaleString('th-TH')} คู่ — การชนด้วย "เลขบัตร + วันที่ + เวลา"
            จึงใช้ไม่ได้ ตรวจว่า <strong>CID_HASH_KEY</strong> ใน .env ของทุกเครื่องที่ใช้ฐานเดียวกัน (เครื่องพัฒนา/เซิร์ฟเวอร์) เป็นค่าเดียวกัน
          </li>
        )}
        {d.pid.cases_all > 0 && d.pid.cases_no_pid === d.pid.cases_all && (
          <li>
            เคสที่ดึงจาก HOSxP ทุกรายการไม่มีเลขบัตร (แฮช) — ตรวจ <strong>CID_ENC_KEY</strong> และ <strong>CID_HASH_KEY</strong> ใน .env ของเซิร์ฟเวอร์ แล้วดึงเคสใหม่
          </li>
        )}
        {hasUnmatched && notPulled.length > 0 && (
          <li>
            ยังไม่ได้ดึงเคสของวันที่ {fmtDays(notPulled)} จาก HOSxP — กดปุ่มด้านล่างเพื่อดึงให้ (หน้ารายการเคสดึงให้เฉพาะ "วันนี้")
          </li>
        )}
        {hasUnmatched && untracked.map((p) => (
          <li key={p.pttype}>
            ผล {p.count.toLocaleString('th-TH')} รายการอยู่ในสิทธิ <strong>{p.pttype}</strong>
            {p.name ? ` (${p.name})` : ''} ซึ่ง{p.known ? 'ยังไม่ได้ตั้ง "ติดตามเบิก"' : 'ยังไม่อยู่ในรายการสิทธิของระบบ'} —{' '}
            {isAdmin ? <Link to="/schemes">ไปตั้งที่ ตั้งค่า › สิทธิการรักษา</Link> : 'ให้ผู้ดูแลตั้งที่ ตั้งค่า › สิทธิการรักษา แล้วกดดึงอีกครั้ง'}
          </li>
        ))}
        {hasUnmatched && d.not_in_hosxp > 0 && <li>ไม่พบเลข vn ใน HOSxP {d.not_in_hosxp.toLocaleString('th-TH')} รายการ (เช่น REP ของฐานอื่น หรือ visit ถูกลบ)</li>}
        {hasUnmatched && d.ipd > 0 && <li>เลข vn เป็นผู้ป่วยใน (มี AN) {d.ipd.toLocaleString('th-TH')} รายการ — ระบบนี้ยังดึงเฉพาะผู้ป่วยนอก</li>}
        {hasUnmatched && d.hn_mismatch > 0 && <li>HN ไม่ตรงกับ HOSxP {d.hn_mismatch.toLocaleString('th-TH')} รายการ — ต้องตรวจด้วยมือ ระบบไม่จับคู่ให้</li>}
        {hasUnmatched && d.no_date > 0 && <li>ไม่มีวันที่รับบริการ {d.no_date.toLocaleString('th-TH')} รายการ</li>}
        {d.his_ok === false && <li>ต่อ HOSxP ไม่ได้ในขณะนี้ จึงบอกสาเหตุได้ไม่ครบ</li>}
      </ul>
      {pull.isError && (
        <p className="alert alert--error" role="alert">
          {pull.error instanceof ApiError ? pull.error.message : 'ดึงข้อมูลไม่สำเร็จ'}
        </p>
      )}
      <div className="toolbar toolbar--range" style={{ padding: 0, border: 0, boxShadow: 'none', background: 'transparent' }}>
        {hasUnmatched && (
          <button type="button" className="btn btn--primary btn--auto btn--small" disabled={pull.isPending || rematch.isPending} onClick={() => pull.mutate()}>
            {pull.isPending ? progress || 'กำลังดึงจาก HOSxP…' : 'ดึงเคสของวันที่ใน REP แล้วชน'}
          </button>
        )}
        {isLead && (
          <button type="button" className="btn btn--secondary btn--auto btn--small" disabled={pull.isPending || rematch.isPending} onClick={() => rematch.mutate()}>
            {rematch.isPending ? 'กำลังจับคู่…' : 'จับคู่ใหม่'}
          </button>
        )}
      </div>
    </section>
  )
}
