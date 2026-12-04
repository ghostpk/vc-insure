import { currentYearBE } from '@/lib/format'

/** เครดิตท้ายหน้า — ทุกหน้าที่ผู้ใช้เห็นต้องมี (ปี พ.ศ. คำนวณจากเครื่อง ห้ามฝังเลขปี) */
export function Credit() {
  return (
    <footer className="site-credit">
      <span>© {currentYearBE()} โรงพยาบาลวชิระภูเก็ต</span>
      <span className="site-credit__sep" aria-hidden="true">
        |
      </span>
      <span>พัฒนาโดย กลุ่มงานสุขภาพดิจิทัล</span>
    </footer>
  )
}
