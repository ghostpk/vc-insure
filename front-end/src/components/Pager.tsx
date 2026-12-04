/**
 * ตัวแบ่งหน้า: บอกช่วงที่แสดง · หน้าแรก/ก่อนหน้า/เลขหน้า/ถัดไป/หน้าสุดท้าย · เลือกจำนวนต่อหน้า
 * page เป็นเลขหน้าฐาน 0 (ตรงกับ offset ที่ส่งให้ back-end)
 */
export const PAGE_SIZES = [50, 100, 200]

/** เลขหน้า (ฐาน 0) ที่จะแสดงเป็นปุ่ม: หน้าแรก/สุดท้าย + หน้าปัจจุบันและเพื่อนบ้าน · null = จุดไข่ปลา */
export function pageWindow(page: number, pages: number): (number | null)[] {
  const keep = new Set<number>([0, pages - 1, page - 1, page, page + 1])
  if (page <= 2) [1, 2, 3].forEach((n) => keep.add(n))
  if (page >= pages - 3) [pages - 2, pages - 3, pages - 4].forEach((n) => keep.add(n))
  const nums = [...keep].filter((n) => n >= 0 && n < pages).sort((a, b) => a - b)
  const out: (number | null)[] = []
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push(null)
    out.push(n)
  })
  return out
}

interface PagerProps {
  page: number
  pageSize: number
  total: number
  onPage: (page: number) => void
  onPageSize?: (size: number) => void
  sizes?: number[]
}

export function Pager({ page, pageSize, total, onPage, onPageSize, sizes = PAGE_SIZES }: PagerProps) {
  if (total <= 0) return null
  const pages = Math.max(1, Math.ceil(total / pageSize))
  const cur = Math.min(page, pages - 1)
  const first = cur * pageSize + 1
  const last = Math.min(total, (cur + 1) * pageSize)
  const fmt = (n: number) => n.toLocaleString('th-TH')

  return (
    <nav className="pager pager--full" aria-label="เลือกหน้า">
      <p className="pager__range" role="status">
        แสดง {fmt(first)}–{fmt(last)} จาก {fmt(total)} รายการ
      </p>
      {pages > 1 && (
        <div className="pager__buttons">
          <button type="button" className="btn btn--secondary btn--small" disabled={cur === 0} onClick={() => onPage(0)} aria-label="หน้าแรก">
            «
          </button>
          <button type="button" className="btn btn--secondary btn--small" disabled={cur === 0} onClick={() => onPage(cur - 1)}>
            ก่อนหน้า
          </button>
          {pageWindow(cur, pages).map((n, i) =>
            n === null ? (
              <span key={`gap-${i}`} className="pager__gap" aria-hidden="true">
                …
              </span>
            ) : (
              <button
                key={n}
                type="button"
                className={`btn btn--small ${n === cur ? 'btn--primary' : 'btn--secondary'}`}
                aria-current={n === cur ? 'page' : undefined}
                aria-label={`หน้า ${n + 1}`}
                onClick={() => onPage(n)}
              >
                {n + 1}
              </button>
            ),
          )}
          <button type="button" className="btn btn--secondary btn--small" disabled={cur + 1 >= pages} onClick={() => onPage(cur + 1)}>
            ถัดไป
          </button>
          <button type="button" className="btn btn--secondary btn--small" disabled={cur + 1 >= pages} onClick={() => onPage(pages - 1)} aria-label="หน้าสุดท้าย">
            »
          </button>
        </div>
      )}
      {onPageSize && (
        <label className="pager__size">
          <span>ต่อหน้า</span>
          <select className="field__input" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} aria-label="จำนวนรายการต่อหน้า">
            {sizes.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
      )}
    </nav>
  )
}
