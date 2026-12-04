import { useState } from 'react'

export interface Series {
  key: string
  /** ชื่อที่แสดงใน legend */
  label: string
  /** สีแท่ง (ใช้ตัวแปรธีม/ค่าที่ผ่านการเลือกให้แยกกันออกทั้งความสว่างและเฉด) */
  color: string
}

export interface GroupDatum {
  /** ป้ายแกน x (สั้น) */
  label: string
  /** ค่าของแต่ละชุด ตาม key ของ Series */
  values: Record<string, number>
  /** ข้อความเต็มใน tooltip / อ่านออกเสียง */
  title: string
  /** กดที่กลุ่มนี้ได้ (เช่น เปิดรายวัน) */
  onSelect?: () => void
  selected?: boolean
  /** ช่วงที่ยังมาไม่ถึง — แสดงเป็นเส้นประจาง ไม่ใช่ศูนย์ */
  future?: boolean
}

function niceMax(v: number): number {
  if (v <= 4) return 4
  const pow = 10 ** Math.floor(Math.log10(v))
  for (const m of [1, 2, 4, 5, 10]) if (v <= m * pow) return m * pow
  return 10 * pow
}

/** ≥ 1 ล้านย่อเป็น "1.2 ล." ที่เหลือแสดงเลขเต็ม (อ่านค่าแกนได้ตรง) */
const compact = (v: number) => (v >= 1_000_000 ? `${(v / 1_000_000).toLocaleString('th-TH', { maximumFractionDigits: 1 })} ล.` : v.toLocaleString('th-TH'))

interface Props {
  series: Series[]
  data: GroupDatum[]
  ariaLabel: string
  height?: number
  /** แสดงป้ายแกน x ทุก N กลุ่ม */
  labelEvery?: number
  /** แปลงค่าแกน y (ค่าเริ่มต้น: 1.2 พ. / 3 ล.) */
  formatTick?: (v: number) => string
  /** แท่งซ้อน: ชุดทั้งหมดต่อกันเป็นแท่งเดียวต่อกลุ่ม (ชุดแรกอยู่ล่างสุด) — ใช้กับสัดส่วนของทั้งหมด เช่น สถานะเคส */
  stacked?: boolean
}

/**
 * กราฟแท่งกลุ่ม (หลายชุดเทียบกันในแต่ละช่วง) — แกน y เดียว ไม่ใช้แกนคู่
 * legend อยู่เหนือกราฟเสมอ (มากกว่า 1 ชุด) · hover/โฟกัสกลุ่มขึ้นค่าทุกชุดใน tooltip · กลุ่มกดได้ด้วยคีย์บอร์ดเมื่อมี onSelect
 * ใช้คู่กับตารางข้อมูลใต้กราฟของแต่ละหน้า (อ่านค่าได้ตรงโดยไม่ต้องพึ่งสี)
 */
export function GroupedBarChart({ series, data, ariaLabel, height = 180, labelEvery = 1, formatTick = compact, stacked = false }: Props) {
  const [active, setActive] = useState<number | null>(null)
  const sum = (d: GroupDatum) => series.reduce((a, s) => a + (d.values[s.key] ?? 0), 0)
  const max = niceMax(Math.max(0, ...(stacked ? data.map(sum) : data.flatMap((d) => series.map((s) => d.values[s.key] ?? 0)))))
  const ticks = [max, max / 2, 0]

  return (
    <div className="gbar" role="group" aria-label={ariaLabel}>
      {series.length > 1 && (
        <ul className="gbar__legend">
          {series.map((s) => (
            <li key={s.key}>
              <span className="gbar__swatch" style={{ background: s.color }} aria-hidden="true" />
              {s.label}
            </li>
          ))}
        </ul>
      )}
      <div className="gbar__wrap">
        <div className="gbar__plot" style={{ height }}>
          <div className="gbar__grid" aria-hidden="true">
            {ticks.map((t) => (
              <div key={t} className="gbar__tick">
                <span>{formatTick(t)}</span>
              </div>
            ))}
          </div>
          <div className="gbar__groups" onMouseLeave={() => setActive(null)}>
            {data.map((d, i) => {
              const Tag = d.onSelect ? 'button' : 'div'
              return (
                <div key={i} className={`gbar__col${d.selected ? ' gbar__col--selected' : ''}${d.future ? ' gbar__col--future' : ''}`}>
                  <Tag
                    {...(d.onSelect ? { type: 'button' as const, onClick: d.onSelect, 'aria-pressed': d.selected ?? false } : {})}
                    className="gbar__hit"
                    aria-label={d.title}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onBlur={() => setActive(null)}
                    tabIndex={0}
                  >
                    {stacked ? (
                      sum(d) === 0 ? (
                        <span className="gbar__bar gbar__bar--zero" style={{ height: 0 }} />
                      ) : (
                        <span className="gbar__stack" style={{ height: `${(sum(d) / max) * 100}%` }}>
                          {series.map((s) => {
                            const v = d.values[s.key] ?? 0
                            return v > 0 ? <span key={s.key} className="gbar__seg" style={{ flexGrow: v, background: s.color }} /> : null
                          })}
                        </span>
                      )
                    ) : (
                      series.map((s) => {
                        const v = d.values[s.key] ?? 0
                        return <span key={s.key} className={`gbar__bar${v === 0 ? ' gbar__bar--zero' : ''}`} style={{ height: `${(v / max) * 100}%`, background: v === 0 ? undefined : s.color }} />
                      })
                    )}
                  </Tag>
                  {active === i && (
                    <span className={`gbar__tip${i > data.length * 0.55 ? ' gbar__tip--left' : ''}`} role="presentation">
                      {d.title}
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        </div>
        <div className="gbar__axis" aria-hidden="true">
          {data.map((d, i) => (
            <span key={i} className={`gbar__label${d.selected ? ' gbar__label--selected' : ''}`}>
              {i % labelEvery === 0 ? d.label : ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
