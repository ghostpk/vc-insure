import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { ThaiDatePicker } from '@/components/ThaiDatePicker'
import { addDays, addMonths, formatThaiLong, formatThaiShort, parseYmd, toYmdString } from '@/lib/thaiDate'

describe('thaiDate', () => {
  it('แสดงเป็น พ.ศ. ภาษาไทย', () => {
    expect(formatThaiShort('2026-11-19')).toBe('19 พ.ย. 2569')
    expect(formatThaiShort('2026-01-01')).toBe('1 ม.ค. 2569')
    expect(formatThaiShort('')).toBe('')
    expect(formatThaiShort('2026-02-30')).toBe('')
    expect(formatThaiLong({ y: 2026, m: 11, d: 19 })).toBe('พฤหัสบดี 19 พฤศจิกายน 2569')
  })
  it('คำนวณวัน/เดือนข้ามเดือน ข้ามปี และปีอธิกสุรทิน', () => {
    expect(toYmdString(addDays({ y: 2026, m: 12, d: 31 }, 1))).toBe('2027-01-01')
    expect(toYmdString(addDays({ y: 2026, m: 3, d: 1 }, -1))).toBe('2026-02-28')
    expect(toYmdString(addDays({ y: 2028, m: 3, d: 1 }, -1))).toBe('2028-02-29')
    expect(toYmdString(addMonths({ y: 2026, m: 1, d: 31 }, 1))).toBe('2026-02-28')
    expect(toYmdString(addMonths({ y: 2026, m: 1, d: 15 }, -1))).toBe('2025-12-15')
    expect(parseYmd('2026-13-01')).toBeNull()
  })
})

function Harness({ initial = '2026-11-19', min, max }: { initial?: string; min?: string; max?: string }) {
  const [v, setV] = useState(initial)
  return (
    <>
      <ThaiDatePicker label="วันที่ทดสอบ" value={v} onChange={setV} min={min} max={max} />
      <output data-testid="val">{v}</output>
    </>
  )
}

describe('ThaiDatePicker', () => {
  it('ปุ่มแสดงวันที่ พ.ศ. และเปิดปฏิทินภาษาไทย (ชื่อเดือน/วัน/ปี พ.ศ.)', async () => {
    render(<Harness />)
    const btn = screen.getByRole('button', { name: /วันที่ทดสอบ: 19 พ\.ย\. 2569/ })
    expect(btn).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(btn)
    const dialog = screen.getByRole('dialog', { name: 'เลือกวันที่ทดสอบ' })
    expect(within(dialog).getByLabelText('เดือน')).toHaveDisplayValue('พฤศจิกายน')
    expect(within(dialog).getByLabelText('ปี พ.ศ.')).toHaveDisplayValue('2569')
    expect(within(dialog).getByRole('button', { name: 'พฤหัสบดี 19 พฤศจิกายน 2569' })).toHaveAttribute('aria-pressed', 'true')
    for (const w of ['อา.', 'จ.', 'อ.', 'พ.', 'พฤ.', 'ศ.', 'ส.']) expect(within(dialog).getByText(w)).toBeInTheDocument()
  })

  it('เลือกวันที่ → ส่งค่า ค.ศ. กลับ ปิดปฏิทิน และปุ่มแสดงวันที่ใหม่เป็น พ.ศ.', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    await userEvent.click(screen.getByRole('button', { name: 'อังคาร 3 พฤศจิกายน 2569' }))
    expect(screen.getByTestId('val')).toHaveTextContent('2026-11-03')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /วันที่ทดสอบ: 3 พ\.ย\. 2569/ })).toBeInTheDocument()
  })

  it('เปลี่ยนเดือน/ปี (พ.ศ.) จากช่องเลือก และปุ่มเดือนก่อนหน้า/ถัดไป', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    await userEvent.selectOptions(screen.getByLabelText('เดือน'), 'สิงหาคม')
    await userEvent.selectOptions(screen.getByLabelText('ปี พ.ศ.'), '2568')
    await userEvent.click(screen.getByRole('button', { name: 'เสาร์ 16 สิงหาคม 2568' }))
    expect(screen.getByTestId('val')).toHaveTextContent('2025-08-16')
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    await userEvent.click(screen.getByRole('button', { name: 'เดือนถัดไป' }))
    expect(screen.getByLabelText('เดือน')).toHaveDisplayValue('กันยายน')
    await userEvent.click(screen.getByRole('button', { name: 'เดือนก่อนหน้า' }))
    await userEvent.click(screen.getByRole('button', { name: 'เดือนก่อนหน้า' }))
    expect(screen.getByLabelText('เดือน')).toHaveDisplayValue('กรกฎาคม')
  })

  it('วันนอกช่วง min/max เลือกไม่ได้ และปุ่มเดือนที่พ้นช่วงถูกล็อก', async () => {
    render(<Harness initial="2026-11-19" min="2026-11-10" max="2026-11-25" />)
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    expect(screen.getByRole('button', { name: 'ศุกร์ 6 พฤศจิกายน 2569' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'พุธ 11 พฤศจิกายน 2569' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'ศุกร์ 27 พฤศจิกายน 2569' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'เดือนก่อนหน้า' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'เดือนถัดไป' })).toBeDisabled()
  })

  it('คีย์บอร์ด: ลูกศรขยับวัน/สัปดาห์ · Enter เลือก · Esc ปิดแล้วคืนโฟกัสให้ปุ่ม', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    await userEvent.keyboard('{ArrowRight}{ArrowDown}')
    expect(screen.getByRole('button', { name: 'ศุกร์ 27 พฤศจิกายน 2569' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('val')).toHaveTextContent('2026-11-27')
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /วันที่ทดสอบ/ })).toHaveFocus()
  })

  it('ปุ่ม "วันนี้" เลือกวันนี้ได้', async () => {
    render(<Harness initial="2020-01-01" />)
    await userEvent.click(screen.getByRole('button', { name: /วันที่ทดสอบ/ }))
    await userEvent.click(screen.getByRole('button', { name: 'วันนี้' }))
    const now = new Date()
    const want = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    expect(screen.getByTestId('val')).toHaveTextContent(want)
  })
})
