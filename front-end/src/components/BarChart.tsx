import { useState } from 'react'

export interface BarDatum {
  /** ป้ายแกน x (สั้น) */
  label: string
  value: number
  /** ข้อความเต็มในกล่อง tooltip / อ่านออกเสียง เช่น "18 พ.ย. 2569: 12 ครั้ง" */
  title: string
}

interface BarChartProps {
  data: BarDatum[]
  /** ชื่อกราฟสำหรับโปรแกรมอ่านหน้าจอ */
  ariaLabel: string
  /** แสดงป้ายแกน x ทุก N แท่ง (กันป้ายทับกัน) */
  labelEvery?: number
  height?: number
}

/** เลขสวยๆ สำหรับเพดานแกน y: 1, 2, 5 × 10^n */
function niceMax(v: number): number {
  if (v <= 4) return 4
  const pow = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 2, 4, 5, 10]) if (v <= m * pow) return m * pow
  return 10 * pow
}

/**
 * กราฟแท่งชุดเดียว (single series) — สีเดียวคือสีหลักของธีม จึงไม่มี legend (ชื่อกราฟบอกอยู่แล้ว)
 * แท่งบาง ปลายบนมน 4px ฐานชิดเส้นฐาน เว้น 2px ระหว่างแท่ง เส้นกริดจาง
 * hover/โฟกัสแท่งแล้วขึ้นค่าใน tooltip · แท่งโฟกัสด้วยคีย์บอร์ดได้ · ตารางข้อมูลเทียบอยู่ใต้กราฟของแต่ละหน้า
 */
export function BarChart({ data, ariaLabel, labelEvery = 1, height = 180 }: BarChartProps) {
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)))
  const ticks = [max, max / 2, 0]

  return (
    <div className="barchart" role="group" aria-label={ariaLabel}>
      <div className="barchart__plot" style={{ height }}>
        <div className="barchart__grid" aria-hidden="true">
          {ticks.map((t) => (
            <div key={t} className="barchart__tick">
              <span>{t.toLocaleString('th-TH')}</span>
            </div>
          ))}
        </div>
        <div className="barchart__bars" onMouseLeave={() => setActive(null)}>
          {data.map((d, i) => (
            <div key={i} className="barchart__col">
              <button
                type="button"
                className={`barchart__bar${active === i ? ' barchart__bar--on' : ''}${d.value === 0 ? ' barchart__bar--zero' : ''}`}
                style={{ height: `${(d.value / max) * 100}%` }}
                aria-label={d.title}
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
              />
              {active === i && (
                <span className={`barchart__tip${i > data.length * 0.6 ? ' barchart__tip--left' : ''}`} role="presentation">
                  {d.title}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
      <div className="barchart__axis" aria-hidden="true">
        {data.map((d, i) => (
          <span key={i} className="barchart__label">
            {i % labelEvery === 0 ? d.label : ''}
          </span>
        ))}
      </div>
    </div>
  )
}
