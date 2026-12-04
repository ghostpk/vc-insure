import { useEffect, useId, useRef, type ReactNode } from 'react'
import { IconClose } from '@/components/icons'

interface ModalProps {
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
}

/**
 * dialog: โฟกัสเข้า dialog ตอนเปิด, Esc และคลิกพื้นหลังปิด, คืนโฟกัสให้ปุ่มที่เปิดตอนปิด,
 * Tab วนอยู่ใน dialog (focus trap แบบเรียบง่าย)
 */
export function Modal({ title, onClose, children, footer, wide = false }: ModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    const focusables = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      )

    // โฟกัสช่องแรกของฟอร์ม (ถ้ามี) ไม่ใช่ปุ่มปิด
    const first = dialog?.querySelector<HTMLElement>('input, select, textarea') ?? dialog
    first?.focus()

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) return
      const head = items[0]
      const tail = items[items.length - 1]
      if (e.shiftKey && document.activeElement === head) {
        e.preventDefault()
        tail.focus()
      } else if (!e.shiftKey && document.activeElement === tail) {
        e.preventDefault()
        head.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div ref={dialogRef} className={`modal-dialog${wide ? ' modal-dialog--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
        <div className="modal-dialog__header">
          <h2 id={titleId} className="modal-dialog__title">
            {title}
          </h2>
          <button type="button" className="modal-dialog__close" onClick={onClose} aria-label="ปิด">
            <IconClose />
          </button>
        </div>
        <div className="modal-dialog__body">{children}</div>
        {footer && <div className="modal-dialog__footer">{footer}</div>}
      </div>
    </div>
  )
}
