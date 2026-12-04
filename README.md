# VC-Insure

ระบบติดตามการเบิกจ่ายสิทธิ UC (บัตรทอง) โรงพยาบาลวชิระภูเก็ต (HCODE 10741)

| โฟลเดอร์ | คืออะไร |
|---|---|
| [back-end/](back-end/) | PHP 8.4 ล้วน (สไตล์ VC: `index.php?p=action` + JWT) · MySQL/MariaDB |
| [front-end/](front-end/) | React 19 + Vite + TypeScript · ธีมโรงพยาบาล (CSS ตรง ไม่ใช้ UI framework) |
| [seed/](seed/) | รหัส C (577) และ DENY (140) จาก สปสช. สำหรับนำเข้าฐานข้อมูล |
| [doc/](doc/) | แผนพัฒนา เงื่อนไขการเบิกปีงบ 2569 ข้อมูลสิทธิ UC/SSS/OFC/FWF |
| [DESIGN.md](DESIGN.md) | ออกแบบระบบทั้งหมด |

สถานะ: รอบ S0 เสร็จ (โครงระบบ, ล็อกอิน HIS, ผู้ใช้, ค้นรหัส C/DENY, ตั้งค่าสิทธิ, สถิติการใช้งาน) · รอบ S1 ส่วนอ่าน REP เสร็จ (อัปโหลด .xls → ตัวอย่าง → บันทึก, ผลรายกองทุน, เคสที่ติดจาก REP) · รอบ S2 เขียนและทดสอบกับ HOSxP จำลองแล้ว (ดึงเคส OPD จาก HOSxP → หน้ารายการเคส → จับคู่กับ REP) แต่ **ยังไม่ได้ทดลองดึงข้อมูลจริง** (ต้องรัน migration 006, ตั้งสิทธิ "ติดตามเบิก" แล้วกด "ดึงจาก HOSxP") — แผนและรุ่นถัดไปดู [doc/DEV-PLAN.md](doc/DEV-PLAN.md)

## รันบนเครื่อง dev

ต้องมี PHP 8.4 (เซิร์ฟเวอร์ทุกตัวเป็น 8.4 แล้ว — ยืนยัน 3 ธ.ค. 69 · ส่วนขยาย pdo_mysql, **pdo_pgsql** (HOSxP ของ รพ. เป็น PostgreSQL), mbstring, openssl, curl สำหรับ proxy) · ตรวจคำเตือนของ 8.4 ก่อน deploy: `php -d error_reporting=-1 -l <ไฟล์>` (เช่น พารามิเตอร์ที่เป็น null ได้ต้องเขียน `?type` เอง) · `tools/scan_php74.php` ไม่จำเป็นแล้ว, MySQL/MariaDB, Node 20+

### 1. back-end

```bash
cd back-end
cp .env.example .env          # แล้วใส่ DB_*, JWT_SECRET, CID_ENC_KEY, CID_HASH_KEY (วิธีสร้างอยู่ในไฟล์)
# สร้างฐานข้อมูลเปล่าก่อน: CREATE DATABASE vc_insure CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

php bin/migrate.php           # สร้างตาราง (รันซ้ำได้ · php bin/migrate.php --status ดูสถานะ)
php bin/import_seed.php       # นำเข้ารหัส C/DENY (รันซ้ำได้ ไม่ทับรหัสที่แอดมินแก้แล้ว)
# ผู้ดูแลสูงสุดคนแรก `sanc` ถูกเพิ่มโดย migration 002 อยู่แล้ว (เข้าด้วยรหัสผ่าน HOSxP ของ sanc)
# เพิ่มชื่อผู้ใช้คนอื่นผ่านหน้า "ผู้ใช้งาน" (ค้นรายชื่อจาก HOSxP แล้วกด "เพิ่ม" — เปิดให้เฉพาะ sanc ตาม USER_MANAGER_USERNAMES) หรือจากบรรทัดคำสั่ง:
#   php bin/create_user.php <username> <viewer|staff|lead|admin|superadmin> "ชื่อ-สกุล"            (รหัสผ่าน HOSxP)
#   php bin/create_user.php <username> superadmin "ชื่อ-สกุล" --local                             (บัญชีสำรอง ถามรหัสผ่านทาง stdin)

php -S 127.0.0.1:8020 -t . router.php                # เซิร์ฟเวอร์ dev
curl "http://127.0.0.1:8020/vc-insure/index.php?p=health"
```

### ตัวดึงเคสจาก HOSxP ตอนกลางคืน (pm2)

ดึงเคสใหม่/เคสที่ถูกแก้ใน HOSxP เข้าระบบทุกคืน (ไม่ต้องกดมือ) — โปรแกรม Node.js เล็กๆ ที่เรียก `bin/sync_his.php` ทีละช่วง: ดูวิธีติดตั้งและตั้งค่าที่ [scheduler/README.md](scheduler/README.md) (`cd scheduler && pm2 start ecosystem.config.js`)

### 2. front-end

```bash
cd front-end
npm install
npm run dev                   # http://127.0.0.1:5180/vc-insure/  (Vite proxy /vc-insure/api → back-end พอร์ต 8020)
npm test                      # 84 เทสต์ (บน Windows ให้รันจาก PowerShell — Git Bash ส่งพาธ /e/ ตัวเล็ก ทำให้ vitest ขึ้น "reading 'config'")
npm run typecheck
```

หน้าบ้านเรียกหลังบ้านผ่าน reverse proxy ที่ `/vc-insure/api` ทั้ง dev และ production (same-origin ไม่พึ่ง CORS · หน้าบ้านไม่ถือความลับ) — ตัวอย่างตั้งค่า nginx/Apache อยู่ใน [doc/DEPLOY-PROXY.md](doc/DEPLOY-PROXY.md)

## ข้อควรระวัง

- **ตารางฐานข้อมูลทุกตัวต้องขึ้นต้นด้วย `insure_`** (เช่น `insure_app_user`) · migration ใหม่ที่ไม่ทำตามนี้จะถูกปฏิเสธโดย `bin/migrate.php`
- **อายุเซสชัน:** ใช้งานรวม 8 ชม. และตัดถ้าไม่มีการใช้งานเกิน 1 ชม. (`SESSION_MAX_HOURS`, `SESSION_IDLE_MINUTES` — `JWT_TTL_MINUTES` เดิมเลิกใช้ ลบทิ้งจาก `.env` ได้) · มีหน้า "สถิติการใช้งาน" เฉพาะ superadmin (DESIGN §9) · migration 003 สร้างตารางเก็บประวัติ ต้องรัน `php bin/migrate.php`
- **เข้าสู่ระบบด้วยรหัสผ่าน HOSxP** แต่ต้องมีชื่อในรายการผู้ใช้ของระบบก่อน (superadmin/admin เป็นผู้เพิ่ม) — ดู DESIGN §9 · HOSxP ล่ม = บัญชี HOSxP เข้าไม่ได้ ต้องมีบัญชีสำรอง (`--local`) ไว้อย่างน้อย 1 บัญชี
- ค่า `HOSXP_DB_*` ใน `.env`: พอร์ต 5432 = PostgreSQL (ระบบเดา driver จากพอร์ต หรือตั้ง `HOSXP_DB_DRIVER=pgsql|mysql`) ใช้ user ที่มีสิทธิ SELECT เท่านั้น · ผลตรวจโครงสร้างตารางจริง: [doc/HIS-HOSXP-CHECKLIST.md](doc/HIS-HOSXP-CHECKLIST.md)
- dev: ถ้า `.env` ของ back-end ตั้ง `INTERNAL_PROXY_SECRET` ให้ตั้ง `DEV_PROXY_KEY` (ใน `front-end/.env.local`) เป็นค่าเดียวกัน ไม่งั้นล็อกอินผ่าน Vite proxy จะได้ 403
- ที่อยู่ใช้งานเฟสแรก (intranet): `support.vcnet.com/vc-insure/` · แนะนำ HTTPS เพราะล็อกอินส่งรหัสผ่าน HOSxP — ดู [doc/DEPLOY-PROXY.md](doc/DEPLOY-PROXY.md)
- `.env` มีความลับ ห้าม commit และห้ามก๊อปข้ามเครื่อง (production ใช้ค่าของเซิร์ฟเวอร์เอง · `APP_DEBUG=false`)
- ไฟล์ REP ที่อัปโหลดมีชื่อ+เลขบัตรผู้ป่วย เก็บใน `back-end/storage/` ซึ่งอยู่นอก git และต้องกันไม่ให้เปิดผ่านเว็บ (`.htaccess` กันไว้แล้ว ต้องทดสอบบน Apache จริง)
- ระบบอ่านข้อมูลจาก HOSxP แบบอ่านอย่างเดียว ห้ามใช้ user ที่เขียนได้
- base path `/vc-insure/` ตั้งไว้ที่ `front-end/vite.config.ts` และ `back-end/index.php` ถ้าย้ายพาธต้องแก้ทั้งสองที่

