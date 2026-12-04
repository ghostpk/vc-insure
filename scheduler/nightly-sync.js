#!/usr/bin/env node
/**
 * ตัวดึงเคสจาก HOSxP ตอนกลางคืน (รันด้วย pm2) — เรียก `php back-end/bin/sync_his.php` ทีละช่วงสั้นๆ ย้อนหลัง N วัน
 *
 *  - ไม่ต่อฐานข้อมูลเอง ไม่ใช้แพ็กเกจเสริม (Node ล้วน) — PHP อ่านค่าเชื่อมต่อจาก back-end/.env ของมันเอง
 *  - แบ่งช่วงทีละ SYNC_CHUNK_DAYS วัน (ค่าเริ่มต้น 7) กันใช้หน่วยความจำ/เวลาเกิน และถ้าช่วงไหนล้มเหลวช่วงอื่นยังทำต่อ
 *  - ฝั่ง PHP มีตัวกันดึงซ้อน (GET_LOCK) อยู่แล้ว: ถ้ามีคนกดดึงในหน้าเว็บอยู่ ช่วงนั้นจะรอแล้วลองใหม่
 *  - ไม่พิมพ์ข้อมูลผู้ป่วย — แสดงเฉพาะช่วงวันที่และตัวเลขสรุปที่ PHP รายงาน
 *
 * ใช้:
 *   pm2 start ecosystem.config.js         รันค้างไว้ ดึงทุกคืนตามเวลา SYNC_AT
 *   node nightly-sync.js --once           ดึงเดี๋ยวนี้ 1 รอบแล้วจบ (ทดลอง/ดึงมือ) เช่น --once --days=3
 *   node nightly-sync.js --dry            แสดงแผนช่วงวันที่ที่จะดึง ไม่รันอะไร
 *
 * ตั้งค่าผ่านตัวแปรสภาพแวดล้อม (ดู README.md): SYNC_AT, SYNC_DAYS, SYNC_CHUNK_DAYS, PHP_BIN, BACKEND_DIR ...
 */
'use strict'

const { spawn } = require('node:child_process')
const path = require('node:path')

// ---------- ตั้งค่า ----------
function intEnv(name, def, min, max) {
  const v = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def
}

const args = process.argv.slice(2)
const flag = (n) => args.includes(`--${n}`)
const opt = (n) => {
  const a = args.find((x) => x.startsWith(`--${n}=`))
  return a ? a.slice(n.length + 3) : undefined
}

const cfg = {
  phpBin: process.env.PHP_BIN || 'php',
  backendDir: path.resolve(process.env.BACKEND_DIR || path.join(__dirname, '..', 'back-end')),
  script: process.env.SYNC_SCRIPT || path.join('bin', 'sync_his.php'),
  // เวลาเริ่มของทุกคืน (เวลาท้องถิ่นของเครื่อง — pm2 ตั้ง TZ ให้ใน ecosystem.config.js) รูปแบบ HH:MM
  at: process.env.SYNC_AT || '02:00',
  // ย้อนหลังกี่วัน (รวมวันนี้) · ฝั่ง PHP รับสูงสุด 62 วันต่อคำสั่ง แต่เราแบ่งเป็นช่วงเล็กอยู่แล้ว
  days: Number.parseInt(opt('days') ?? '', 10) || intEnv('SYNC_DAYS', 45, 1, 180),
  chunkDays: intEnv('SYNC_CHUNK_DAYS', 7, 1, 31),
  chunkTimeoutMin: intEnv('SYNC_CHUNK_TIMEOUT_MIN', 30, 1, 240),
  retries: intEnv('SYNC_RETRIES', 2, 0, 10),
  retryWaitMin: intEnv('SYNC_RETRY_WAIT_MIN', 10, 0, 120),
  busyWaitSec: intEnv('SYNC_BUSY_WAIT_SEC', 30, 1, 600),
  busyTries: intEnv('SYNC_BUSY_TRIES', 10, 1, 100),
  runOnStart: /^(1|true|yes)$/i.test(process.env.SYNC_RUN_ON_START || ''),
}

// ข้อความที่ PHP ตอบเมื่อมีรอบอื่นกำลังดึงอยู่ (models/sync_his.php) — exit 0 แต่ไม่ได้ดึงจริง
const BUSY_TEXT = 'มีการดึงข้อมูลจาก HOSxP อยู่ในขณะนี้'

// ---------- เครื่องมือ ----------
const pad = (n) => String(n).padStart(2, '0')
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const stamp = () => {
  const d = new Date()
  return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}
const log = (msg) => console.log(`[${stamp()}] ${msg}`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** แบ่ง [today-(days-1), today] เป็นช่วงละ chunkDays วัน เรียงจากเก่าไปใหม่ */
function planChunks(days, chunkDays, today = new Date()) {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - (days - 1))
  const out = []
  for (let s = new Date(start); s <= end; s = new Date(s.getFullYear(), s.getMonth(), s.getDate() + chunkDays)) {
    const e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + chunkDays - 1)
    out.push({ from: ymd(s), to: ymd(e > end ? end : e) })
  }
  return out
}

/** เวลา ms จนถึง HH:MM ถัดไป (ถ้าเลยเวลาของวันนี้แล้วเป็นพรุ่งนี้) */
function msUntilNext(at, now = new Date()) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(at)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error(`SYNC_AT ไม่ถูกต้อง: "${at}" (ต้องเป็น HH:MM เช่น 02:00)`)
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2]), 0, 0)
  if (next <= now) next.setDate(next.getDate() + 1)
  return next.getTime() - now.getTime()
}

// ---------- รัน PHP 1 ช่วง ----------
let child = null

function runPhp(from, to) {
  return new Promise((resolve) => {
    const argv = [cfg.script, `--from=${from}`, `--to=${to}`]
    const p = spawn(cfg.phpBin, argv, { cwd: cfg.backendDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    child = p
    let out = ''
    let err = ''
    const killTimer = setTimeout(() => {
      log(`หมดเวลา ${cfg.chunkTimeoutMin} นาที — หยุดช่วง ${from}..${to}`)
      p.kill('SIGKILL')
    }, cfg.chunkTimeoutMin * 60 * 1000)
    p.stdout.on('data', (b) => { out += b })
    p.stderr.on('data', (b) => { err += b })
    p.on('error', (e) => {
      clearTimeout(killTimer)
      child = null
      resolve({ ok: false, code: -1, text: `เปิด ${cfg.phpBin} ไม่ได้: ${e.message}` })
    })
    p.on('close', (code) => {
      clearTimeout(killTimer)
      child = null
      resolve({ ok: code === 0, code, text: (out.trim() || err.trim()).split('\n').slice(-3).join(' | ') })
    })
  })
}

/** ดึงช่วงเดียว: รอแล้วลองใหม่เมื่อมีรอบอื่นค้างอยู่ (busy) และลองใหม่เมื่อล้มเหลว */
async function syncChunk(c) {
  for (let attempt = 0; attempt <= cfg.retries; attempt++) {
    let r
    for (let b = 0; b < cfg.busyTries; b++) {
      r = await runPhp(c.from, c.to)
      if (!(r.ok && r.text.includes(BUSY_TEXT))) break
      log(`${c.from}..${c.to}: มีรอบอื่นกำลังดึงอยู่ รอ ${cfg.busyWaitSec} วินาที (${b + 1}/${cfg.busyTries})`)
      await sleep(cfg.busyWaitSec * 1000)
    }
    if (r.ok && !r.text.includes(BUSY_TEXT)) {
      log(`${c.from}..${c.to}: ${r.text}`)
      return true
    }
    log(`${c.from}..${c.to}: ล้มเหลว (exit ${r.code}) ${r.text}`)
    if (attempt < cfg.retries) {
      log(`ลองใหม่ในอีก ${cfg.retryWaitMin} นาที (${attempt + 1}/${cfg.retries})`)
      await sleep(cfg.retryWaitMin * 60 * 1000)
    }
  }
  return false
}

let running = false

async function runAll() {
  if (running) {
    log('รอบก่อนหน้ายังไม่จบ — ข้ามรอบนี้')
    return false
  }
  running = true
  const t0 = Date.now()
  const chunks = planChunks(cfg.days, cfg.chunkDays)
  log(`เริ่มดึงย้อนหลัง ${cfg.days} วัน (${chunks[0].from} – ${chunks[chunks.length - 1].to}) แบ่ง ${chunks.length} ช่วง`)
  let failed = 0
  for (const c of chunks) {
    if (!(await syncChunk(c))) failed++
  }
  log(`จบ: สำเร็จ ${chunks.length - failed}/${chunks.length} ช่วง ใช้เวลา ${Math.round((Date.now() - t0) / 1000)} วินาที`)
  running = false
  return failed === 0
}

// ---------- ทำงานหลัก ----------
function scheduleNext() {
  const ms = msUntilNext(cfg.at)
  const when = new Date(Date.now() + ms)
  log(`รอบถัดไป ${ymd(when)} ${pad(when.getHours())}:${pad(when.getMinutes())} (อีก ${Math.round(ms / 60000)} นาที)`)
  setTimeout(async () => {
    try {
      await runAll()
    } catch (e) {
      log(`ผิดพลาดที่ไม่คาดคิด: ${e && e.message ? e.message : e}`)
      running = false
    }
    scheduleNext()
  }, ms)
}

function shutdown(sig) {
  log(`ได้รับ ${sig} — หยุด`)
  if (child) child.kill('SIGTERM')
  process.exit(0)
}

async function main() {
  if (flag('dry')) {
    console.log(`PHP: ${cfg.phpBin}  ·  back-end: ${cfg.backendDir}  ·  เวลาทุกคืน: ${cfg.at}`)
    for (const c of planChunks(cfg.days, cfg.chunkDays)) console.log(`  ${c.from} .. ${c.to}`)
    return
  }
  if (flag('once')) {
    process.exit((await runAll()) ? 0 : 1)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  log(`ตัวดึงกลางคืนเริ่มทำงาน · ทุกคืน ${cfg.at} · ย้อน ${cfg.days} วัน ช่วงละ ${cfg.chunkDays} วัน · PHP=${cfg.phpBin}`)
  if (cfg.runOnStart) await runAll()
  scheduleNext()
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`[${stamp()}] ${e && e.message ? e.message : e}`)
    process.exit(1)
  })
}

module.exports = { planChunks, msUntilNext }
