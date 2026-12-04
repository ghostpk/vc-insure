# การเชื่อมหน้าบ้าน → หลังบ้านผ่าน reverse proxy

**ที่อยู่ใช้งาน (เฟสแรก ใน intranet):** `support.vcnet.com/vc-insure/` — หน้าบ้านและ API อยู่โดเมนเดียวกัน หน้าบ้านที่ `/vc-insure/` และ API ที่ `/vc-insure/api/` ตรงกับ `base` ของ Vite (`/vc-insure/`) และการเช็ค path ของหลังบ้าน (ขึ้นต้นด้วย `vc-insure`) ที่ตั้งไว้แล้ว ไม่ต้องแก้โค้ด

```
เบราว์เซอร์ ──► เว็บเซิร์ฟเวอร์/proxy ──► หลังบ้าน PHP
  /vc-insure/         (ไฟล์ static ของ front-end)
  /vc-insure/api/…    ──► (ถอด Origin + แนบ X-Internal-Proxy-Key) ──► /vc-insure/index.php?p=…
```

หน้าบ้านเรียก `/vc-insure/api/index.php?p=<action>` (same-origin) **ทั้ง dev และ production** — ตัวแปรเดียว ไม่ต้องแก้ตอน build

## ทำไมต้องผ่าน proxy

- **ความลับไม่อยู่ที่หน้าบ้าน** — หลังบ้านตั้ง `INTERNAL_PROXY_SECRET` ให้ route สาธารณะ (`login`, `health`) รับเฉพาะคำขอที่มี header `X-Internal-Proxy-Key` ตรงกัน (เปรียบด้วย `hash_equals`) หน้าบ้านเป็น JavaScript ใครก็เปิดดูได้ จึงฝังค่านี้ไม่ได้ ให้ proxy แนบแทน
- **ไม่ต้องใช้ CORS** — เบราว์เซอร์เห็นเป็น origin เดียวกัน
- เปิดหลังบ้านได้เฉพาะ proxy (ปิดพอร์ต/ไฟร์วอลล์ไม่ให้เรียกตรงจากภายนอก) — ผู้ใช้ไม่เห็น IP/พอร์ตของหลังบ้าน

## แบบที่ใช้จริงของ รพ.: proxy เป็นไฟล์ PHP (ไม่ใช่ Apache ProxyPass)

ระบบอื่นของ รพ. (vcattendance, map3D, SimVCH) ใช้ไฟล์ PHP ที่วางบนเว็บเซิร์ฟเวอร์หน้าบ้าน แล้วใช้ cURL ส่งต่อไปที่ `api.vcnet.com` — vc-insure ใช้แบบเดียวกัน:

| ไฟล์ใน repo | วางที่ | หน้าที่ |
|---|---|---|
| [deploy/proxy-vcinsure.php](../deploy/proxy-vcinsure.php) | `support.vcnet.com/vc-insure/api/index.php` | ส่งต่อ `?p=…` ไป `http://api.vcnet.com/vc-insure/index.php` พร้อม header ลับ + IP จริง และส่ง `X-Refresh-Token` กลับให้เบราว์เซอร์ |
| [deploy/frontend.htaccess](../deploy/frontend.htaccess) | `support.vcnet.com/vc-insure/.htaccess` | React Router (รีเฟรชหน้าย่อยไม่ 404) + header ความปลอดภัย — มีสำเนาที่ `front-end/public/.htaccess` จึงติดไปกับ `dist/` ทุก build แล้ว (แก้ทั้งสองไฟล์ให้ตรงกัน); อัปโหลดต้องเปิดแสดงไฟล์ซ่อน และห้ามลบ `api/` (proxy ไม่ได้อยู่ใน `dist/`) |
| `front-end/dist/*` | `support.vcnet.com/vc-insure/` | หน้าบ้านที่ build แล้ว (`npm run build` ไม่ต้องตั้ง env) |

ตั้ง `PROXY_KEY` ในไฟล์ proxy บนเซิร์ฟเวอร์ให้ตรงกับ `INTERNAL_PROXY_SECRET` ใน `.env` ของ back-end (ห้ามใส่ค่าจริงใน git) และใส่ IP ของเซิร์ฟเวอร์ `support.vcnet.com` ใน `TRUSTED_PROXIES` ของ back-end
**proxy ต้องส่งต่อ header ตอบกลับ `X-Refresh-Token`** (ไฟล์ตัวอย่างทำให้แล้ว) ไม่งั้นเซสชันจะหมดหลัง 1 ชั่วโมงแม้กำลังใช้งาน

ตัวอย่าง nginx/Apache ข้างล่างเป็นทางเลือกถ้าวันหน้าย้ายไปใช้ reverse proxy จริง

## สิ่งที่ proxy ต้องทำ (ครบ 4 ข้อ)

1. ส่ง `/vc-insure/api/…` ไป `/vc-insure/…` ของหลังบ้าน (หลังบ้านเช็คว่า path ขึ้นต้นด้วย `vc-insure`)
2. แนบ `X-Internal-Proxy-Key: <ค่าเดียวกับ INTERNAL_PROXY_SECRET ใน .env ของหลังบ้าน>` และ**เขียนทับ**ค่าที่ client ส่งมา (กันปลอม)
3. ถอด header `Origin` (หลังบ้านจะมองเป็นคำขอจากเซิร์ฟเวอร์ ไม่ติดด่าน CORS) — หรือจะเพิ่ม origin ของเว็บใน `CORS_ALLOWED_ORIGINS` แทนก็ได้ แต่ถอดง่ายกว่า
4. ส่ง IP จริงของผู้ใช้ด้วย header `X-Forwarded-For` แบบ**เขียนทับ** (ไม่ใช่ต่อท้ายของ client) แล้วตั้ง `TRUSTED_PROXIES=<IP ของ proxy>` ใน `.env` ของหลังบ้าน — ไม่ตั้ง หลังบ้านจะเห็นทุกคำขอมาจาก IP ของ proxy ทำให้บันทึกการใช้งานไม่มี IP จริง และตัวล็อกการเดารหัสต่อ IP (`LOGIN_IP_MAX_FAILS`) จะนับรวมทุกคนเป็นก้อนเดียว หลังบ้านใช้ค่า**ท้ายสุด**ของ `X-Forwarded-For` เฉพาะเมื่อ `REMOTE_ADDR` อยู่ใน `TRUSTED_PROXIES`

## ตัวอย่าง nginx

> ตัวอย่างนี้ยังไม่ได้ทดสอบบนเซิร์ฟเวอร์จริงของ รพ. ต้องปรับพาธ/พอร์ตให้ตรง

```nginx
# หน้าบ้าน (ไฟล์จาก front-end/dist)
location /vc-insure/ {
    alias /var/www/vc-insure/;
    try_files $uri $uri/ /vc-insure/index.html;
}

# API → หลังบ้าน PHP (ตัวอย่าง: php-fpm หรือ Apache/PHP ที่ 127.0.0.1:8020 แล้ว)
location /vc-insure/api/ {
    proxy_pass http://127.0.0.1:8020/vc-insure/;        # ตัด /api ออก
    proxy_set_header Host $host;
    proxy_set_header Origin "";                         # ข้อ 3
    proxy_set_header X-Internal-Proxy-Key "ค่าลับเดียวกับ INTERNAL_PROXY_SECRET";   # ข้อ 2 (เขียนทับของ client)
    proxy_set_header X-Forwarded-For $remote_addr;      # ข้อ 4
    proxy_connect_timeout 5s;
    proxy_read_timeout 60s;
    client_max_body_size 20m;                           # อัปโหลดไฟล์ REP (ปรับตามขนาดจริง)
}
```

## ตัวอย่าง Apache (mod_proxy + mod_headers)

```apache
ProxyPass        /vc-insure/api/ http://127.0.0.1:8020/vc-insure/
ProxyPassReverse /vc-insure/api/ http://127.0.0.1:8020/vc-insure/

<Location /vc-insure/api/>
    RequestHeader unset Origin
    RequestHeader set X-Internal-Proxy-Key "ค่าลับเดียวกับ INTERNAL_PROXY_SECRET"
</Location>
```

## ตรวจว่าตั้งถูก

```bash
# ผ่าน proxy — ต้องได้ {"success":true,"data":{"db":true}}
curl http://support.vcnet.com/vc-insure/api/index.php?p=health

# เรียกหลังบ้านตรงโดยไม่มี header ลับ — ต้องได้ 403 Forbidden (ถ้าตั้ง INTERNAL_PROXY_SECRET แล้ว)
curl -i http://127.0.0.1:8020/vc-insure/index.php?p=health
```

**อาการค้าง "กำลังตรวจสอบการเข้าสู่ระบบ…" (เจอจริง 4 ธ.ค. 69):** ผ่าน proxy ใช้ 35–70 วินาที แต่เรียก `api.vcnet.com` ตรงใช้ 0.01 วินาที และ proxy ตอบเร็วเมื่อไม่ได้ส่งต่อ (ลอง `curl -X PUT …?p=me` ได้ 405 ทันที) → ขาที่ `support.vcnet.com` ต่อไป `api.vcnet.com` ช้า น่าจะเป็นการค้นชื่อ (DNS/IPv6) บนเครื่อง proxy
แก้: proxy บังคับ IPv4 แล้ว และใส่ `TARGET_IP` (IP ของ api.vcnet.com) ในไฟล์บนเซิร์ฟเวอร์ได้ หรือเพิ่มบรรทัดใน `/etc/hosts` ของเครื่อง proxy · ทดสอบบนเครื่อง proxy: `getent hosts api.vcnet.com` และ `time curl -s -o /dev/null http://api.vcnet.com/vc-insure/index.php?p=me`

## ข้อควรรู้เรื่อง intranet และ HTTPS

ล็อกอินของระบบนี้ส่ง**รหัสผ่าน HOSxP**ของผู้ใช้ไปกับคำขอ `login` ถ้า `support.vcnet.com` ยังเป็น `http://` รหัสผ่านจะวิ่งบนเครือข่ายภายในแบบไม่เข้ารหัส ใครดักแพ็กเก็ตในวง LAN เดียวกันได้ก็อ่านได้ ระบบนี้ไม่เก็บรหัสผ่านไว้เองก็จริง แต่ถ้ารหัสนี้เป็นตัวเดียวกับที่ใช้เปิด HOSxP ผลกระทบกว้างกว่าตัวระบบนี้ แนะนำให้เปิด HTTPS (ใบรับรองจาก CA ภายใน รพ.) ก่อนให้เจ้าหน้าที่ใช้งานจริง หรืออย่างน้อยยืนยันกับทีมเครือข่ายว่า VLAN นี้ปลอดภัยพอ

## dev

`npm run dev` ใช้ Vite proxy ที่ทำ 4 ข้อข้างบนให้แล้ว ถ้า `.env` ของหลังบ้านตั้ง `INTERNAL_PROXY_SECRET` ให้ตั้ง `DEV_PROXY_KEY` ใน `front-end/.env.local` เป็นค่าเดียวกัน (ไม่ตั้ง = ล็อกอินได้ 403)

## ที่ยังไม่ได้ทำ

- ยังไม่ได้ทดสอบบน nginx/Apache จริง (ทดสอบแล้วเฉพาะ Vite proxy ซึ่งทำ 4 ข้อเหมือนกัน) และ `.htaccess` ของหลังบ้านยังไม่ได้ทดสอบบน Apache จริง
