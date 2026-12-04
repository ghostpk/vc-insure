import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { Pager, pageWindow } from '@/components/Pager'

describe('pageWindow', () => {
  it('น้อยหน้า → แสดงทุกหน้า', () => {
    expect(pageWindow(0, 3)).toEqual([0, 1, 2])
  })
  it('อยู่หน้าแรกของ 33 หน้า → 1 2 3 4 … 33', () => {
    expect(pageWindow(0, 33)).toEqual([0, 1, 2, 3, null, 32])
  })
  it('อยู่กลาง → หน้าแรก … เพื่อนบ้าน … หน้าสุดท้าย', () => {
    expect(pageWindow(15, 33)).toEqual([0, null, 14, 15, 16, null, 32])
  })
  it('อยู่ท้าย → 1 … 30 31 32 33', () => {
    expect(pageWindow(32, 33)).toEqual([0, null, 29, 30, 31, 32])
  })
})

describe('Pager', () => {
  it('บอกช่วงที่แสดงและจำนวนทั้งหมด', () => {
    render(<Pager page={1} pageSize={50} total={1611} onPage={() => {}} />)
    expect(screen.getByRole('status')).toHaveTextContent('แสดง 51–100 จาก 1,611 รายการ')
  })

  it('กดเลขหน้า / ถัดไป / หน้าสุดท้าย / หน้าแรก เรียก onPage ด้วยเลขหน้าฐาน 0', async () => {
    const onPage = vi.fn()
    render(<Pager page={1} pageSize={50} total={1611} onPage={onPage} />)
    await userEvent.click(screen.getByRole('button', { name: 'หน้า 3' }))
    expect(onPage).toHaveBeenLastCalledWith(2)
    await userEvent.click(screen.getByRole('button', { name: 'ถัดไป' }))
    expect(onPage).toHaveBeenLastCalledWith(2)
    await userEvent.click(screen.getByRole('button', { name: 'หน้าสุดท้าย' }))
    expect(onPage).toHaveBeenLastCalledWith(32)
    await userEvent.click(screen.getByRole('button', { name: 'หน้าแรก' }))
    expect(onPage).toHaveBeenLastCalledWith(0)
    expect(screen.getByRole('button', { name: 'หน้า 2' })).toHaveAttribute('aria-current', 'page')
  })

  it('หน้าแรก: ปุ่มก่อนหน้า/หน้าแรกถูกล็อก · หน้าสุดท้าย: ปุ่มถัดไปถูกล็อก', () => {
    const { rerender } = render(<Pager page={0} pageSize={50} total={120} onPage={() => {}} />)
    expect(screen.getByRole('button', { name: 'ก่อนหน้า' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'หน้าแรก' })).toBeDisabled()
    rerender(<Pager page={2} pageSize={50} total={120} onPage={() => {}} />)
    expect(screen.getByRole('button', { name: 'ถัดไป' })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('แสดง 101–120 จาก 120 รายการ')
  })

  it('เปลี่ยนจำนวนต่อหน้า', async () => {
    const onSize = vi.fn()
    render(<Pager page={0} pageSize={50} total={500} onPage={() => {}} onPageSize={onSize} />)
    await userEvent.selectOptions(screen.getByLabelText('จำนวนรายการต่อหน้า'), '100')
    expect(onSize).toHaveBeenCalledWith(100)
  })

  it('หน้าเดียว: ไม่มีปุ่มเลื่อนหน้า แต่ยังบอกช่วง · ไม่มีรายการ: ไม่แสดงอะไร', () => {
    const { container, rerender } = render(<Pager page={0} pageSize={50} total={2} onPage={() => {}} />)
    expect(screen.queryByRole('button', { name: 'ถัดไป' })).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('แสดง 1–2 จาก 2 รายการ')
    rerender(<Pager page={0} pageSize={50} total={0} onPage={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })
})
