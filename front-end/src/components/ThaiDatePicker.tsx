import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import {
  MONTHS_FULL,
  WEEKDAYS_SHORT,
  addDays,
  addMonths,
  compareYmd,
  daysInMonth,
  formatThaiLong,
  formatThaiShort,
  parseYmd,
  todayYmd,
  toBE,
  toYmdString,
  weekdayOf,
  type Ymd,
} from '@/lib/thaiDate'
import { IconClose } from '@/components/icons'

interface Props {
  /** 'YYYY-MM-DD' (ค.ศ.) — แสดงผลเป็น พ.ศ. */
  value: string
  onChange: (value: string) => void
  /** ชื่อช่องสำหรับโปรแกรมอ่านหน้าจอ (ไม่แสดงบนจอ) */
  label: string
  min?: string
  max?: string
  id?: string
}

/**
 * ปฏิทินเลือกวันที่ภาษาไทย ปี พ.ศ. — ใช้แทน <input type="date"> ที่แสดงตามภาษา/ปีของเบราว์เซอร์
 * คีย์บอร์ด: ลูกศร = ขยับวัน/สัปดาห์ · PageUp/PageDown = เดือน · Home/End = ต้น/ท้ายสัปดาห์ · Enter = เลือก · Esc = ปิด
 */
export function ThaiDatePicker({ value, onChange, label, min, max, id }: Props) {
  const autoId = useId()
  const btnId = id ?? `tdp-${autoId}`
  const [open, setOpen] = useState(false)
  const selected = parseYmd(value)
  const minV = parseYmd(min)
  const maxV = parseYmd(max)
  const today = todayYmd()
  // เดือนที่กำลังดู + วันที่ที่ถือโฟกัสคีย์บอร์ด
  const [focus, setFocus] = useState<Ymd>(selected ?? today)
  const wrap = useRef<HTMLDivElement>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  const disabled = (v: Ymd) => (minV !== null && compareYmd(v, minV) < 0) || (maxV !== null && compareYmd(v, maxV) > 0)
  const clamp = (v: Ymd): Ymd => (minV && compareYmd(v, minV) < 0 ? minV : maxV && compareYmd(v, maxV) > 0 ? maxV : v)

  function openPicker() {
    setFocus(clamp(selected ?? today))
    moveFocus.current = true
    setOpen(true)
  }
  function close(returnFocus = true) {
    setOpen(false)
    if (returnFocus) btn.current?.focus()
  }
  function pick(v: Ymd) {
    if (disabled(v)) return
    onChange(toYmdString(v))
    close()
  }
  function go(v: Ymd) {
    setFocus(clamp(v))
    moveFocus.current = true
  }

  // โฟกัสไปที่ปุ่มวันที่ถือโฟกัส หลังเปิด/ขยับด้วยคีย์บอร์ด
  useEffect(() => {
    if (!open || !moveFocus.current) return
    moveFocus.current = false
    grid.current?.querySelector<HTMLButtonElement>('button[data-focus="true"]')?.focus()
  })

  // คลิกนอกปฏิทิน = ปิด
  useEffect(() => {
    if (!open) return
    function onDown(e: MouseEvent) {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function onGridKey(e: KeyboardEvent) {
    const keys: Record<string, () => Ymd> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, -1),
      PageDown: () => addMonths(focus, 1),
      Home: () => addDays(focus, -weekdayOf(focus)),
      End: () => addDays(focus, 6 - weekdayOf(focus)),
    }
    const f = keys[e.key]
    if (f) {
      e.preventDefault()
      go(f())
    }
  }

  function onDialogKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  // ตารางเดือนที่ดู (เริ่มวันอาทิตย์) — ช่องว่างหน้าเดือนเป็น null
  const first: Ymd = { y: focus.y, m: focus.m, d: 1 }
  const cells: (Ymd | null)[] = [
    ...Array.from({ length: weekdayOf(first) }, () => null),
    ...Array.from({ length: daysInMonth(focus.y, focus.m) }, (_, i) => ({ y: focus.y, m: focus.m, d: i + 1 })),
  ]

  // ช่วงปีที่เลือกได้ (พ.ศ.): ตาม min/max ถ้ามี ไม่งั้น ±10 ปีจากปีปัจจุบัน
  const yMin = minV ? minV.y : today.y - 10
  const yMax = maxV ? maxV.y : today.y + 10
  const years: number[] = []
  for (let y = Math.min(yMin, focus.y); y <= Math.max(yMax, focus.y); y += 1) years.push(y)

  const shown = formatThaiShort(value)
  const prevDisabled = minV !== null && compareYmd(addMonths(first, -1), { y: minV.y, m: minV.m, d: 1 }) < 0
  const nextDisabled = maxV !== null && compareYmd(addMonths(first, 1), { y: maxV.y, m: maxV.m, d: 1 }) > 0

  return (
    <div className="tdp" ref={wrap} onKeyDown={open ? onDialogKey : undefined}>
      <button
        type="button"
        id={btnId}
        ref={btn}
        className="field__input tdp__button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${label}: ${shown || 'ยังไม่ได้เลือก'}`}
        onClick={() => (open ? close(false) : openPicker())}
      >
        <svg viewBox="0 0 24 24" width="1.1em" height="1.1em" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
          <path d="M3.5 10h17M8 3v4M16 3v4" />
        </svg>
        <span>{shown || 'เลือกวันที่'}</span>
      </button>

      {open && (
        <div className="tdp__panel" role="dialog" aria-label={`เลือก${label}`}>
          <div className="tdp__head">
            <button type="button" className="btn btn--secondary btn--small" aria-label="เดือนก่อนหน้า" disabled={prevDisabled} onClick={() => go(addMonths(focus, -1))}>
              ‹
            </button>
            <select
              className="field__input tdp__select"
              aria-label="เดือน"
              value={focus.m}
              onChange={(e) => go({ y: focus.y, m: Number(e.target.value), d: Math.min(focus.d, daysInMonth(focus.y, Number(e.target.value))) })}
            >
              {MONTHS_FULL.map((name, i) => (
                <option key={name} value={i + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              className="field__input tdp__select"
              aria-label="ปี พ.ศ."
              value={focus.y}
              onChange={(e) => go({ y: Number(e.target.value), m: focus.m, d: Math.min(focus.d, daysInMonth(Number(e.target.value), focus.m)) })}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {toBE(y)}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn--secondary btn--small" aria-label="เดือนถัดไป" disabled={nextDisabled} onClick={() => go(addMonths(focus, 1))}>
              ›
            </button>
          </div>

          <div className="tdp__grid" role="group" aria-label={`${MONTHS_FULL[focus.m - 1]} ${toBE(focus.y)}`} ref={grid} onKeyDown={onGridKey}>
            <div className="tdp__row" aria-hidden="true">
              {WEEKDAYS_SHORT.map((w) => (
                <span key={w} className="tdp__dow">
                  {w}
                </span>
              ))}
            </div>
            <div className="tdp__days">
              {cells.map((c, i) =>
                c === null ? (
                  <span key={`b${i}`} aria-hidden="true" />
                ) : (
                  <button
                    key={c.d}
                    type="button"
                    className={`tdp__day${selected && compareYmd(c, selected) === 0 ? ' tdp__day--selected' : ''}${compareYmd(c, today) === 0 ? ' tdp__day--today' : ''}`}
                    tabIndex={c.d === focus.d ? 0 : -1}
                    data-focus={c.d === focus.d ? 'true' : undefined}
                    aria-label={formatThaiLong(c)}
                    aria-pressed={selected !== null && compareYmd(c, selected) === 0}
                    aria-current={compareYmd(c, today) === 0 ? 'date' : undefined}
                    disabled={disabled(c)}
                    onClick={() => pick(c)}
                  >
                    {c.d}
                  </button>
                ),
              )}
            </div>
          </div>

          <div className="tdp__foot">
            <button type="button" className="btn btn--secondary btn--small" disabled={disabled(today)} onClick={() => pick(today)}>
              วันนี้
            </button>
            <button type="button" className="btn btn--secondary btn--small" onClick={() => close()}>
              <IconClose /> ปิด
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
