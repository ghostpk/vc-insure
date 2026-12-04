import Swal from 'sweetalert2'

/**
 * SweetAlert ที่เดียว (ธีมอยู่ใน index.css ส่วน .swal-brand) — ใช้กับคำยืนยันและ toast เท่านั้น
 * ข้อผิดพลาดของฟอร์มให้แสดงในหน้า (role="alert") ไม่ใช้ dialog
 */
const base = Swal.mixin({
  buttonsStyling: false,
  heightAuto: false,
  customClass: {
    popup: 'swal-brand',
    title: 'swal-brand__title',
    actions: 'swal-brand__actions',
    confirmButton: 'btn btn--primary swal-brand__btn',
    cancelButton: 'btn btn--secondary swal-brand__btn',
  },
})

/** คำยืนยัน: reverseButtons + focusCancel เพื่อกด Enter รัวๆ แล้วไม่ยืนยันพลาด */
export async function confirmAction(title: string, text: string, confirmText: string): Promise<boolean> {
  const result = await base.fire({
    icon: 'question',
    title,
    text,
    showCancelButton: true,
    confirmButtonText: confirmText,
    cancelButtonText: 'ยกเลิก',
    reverseButtons: true,
    focusCancel: true,
  })
  return result.isConfirmed
}

const toastBase = Swal.mixin({
  toast: true,
  position: 'top-end',
  showConfirmButton: false,
  timer: 2600,
  timerProgressBar: true,
  buttonsStyling: false,
  customClass: { popup: 'swal-brand swal-brand--toast', title: 'swal-brand__title' },
})

export function toast(message: string): void {
  void toastBase.fire({
    icon: 'success',
    title: message,
  })
}
