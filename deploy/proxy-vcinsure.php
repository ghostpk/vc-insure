<?php

/**
 * Proxy ของ VC-Insure (intranet)  support.vcnet.com/vc-insure/
 * วางเป็น  .../vc-insure/api/index.php   (ตรงกับ API_BASE = /vc-insure/api ใน front-end — หน้าบ้านเรียก /vc-insure/api/index.php?p=...)
 *
 * แพตเทิร์นเดียวกับ vcattendance/deploy/proxy-admin.php: ให้หน้าเว็บเรียก API แบบ same-origin แล้วส่งต่อฝั่งเซิร์ฟเวอร์ไปที่
 * back-end บน api.vcnet.com — ไม่ต้องตั้ง CORS และไม่ติด mixed content · โค้ดไฟล์นี้รองรับ PHP 7.2+ (ต้องมีส่วนขยาย curl)
 *
 * ต้องทำ 3 อย่างให้ตรงกับ .env ของ back-end ปลายทาง:
 *   1) PROXY_KEY = INTERNAL_PROXY_SECRET (ไม่งั้น login/health ได้ 403 — ตั้งใจ) · ห้ามเอาค่าจริงใส่ใน git ใส่บนเซิร์ฟเวอร์เท่านั้น
 *   2) ใส่ IP ของเซิร์ฟเวอร์ที่วางไฟล์นี้ (ตามที่ api.vcnet.com เห็น) ใน TRUSTED_PROXIES ของ .env ปลายทาง
 *      เพื่อให้บันทึกการใช้งาน/ล็อกการเดารหัสใช้ IP จริงของผู้ใช้ ไม่ใช่ IP ของ proxy
 *   3) ต้องส่งต่อ header ตอบกลับ X-Refresh-Token (ไฟล์นี้ทำให้แล้ว) — เป็น token ใหม่ที่ต่ออายุช่วงว่างของเซสชัน
 *      ถ้า proxy ตัด header นี้ ผู้ใช้จะถูกตัดออกจากระบบหลัง 1 ชั่วโมงทั้งที่ใช้งานอยู่
 */

const TARGET = 'http://api.vcnet.com/vc-insure/index.php';
// IP ของ api.vcnet.com (ไม่บังคับ) — ใส่แล้ว curl ไม่ต้องค้นชื่อผ่าน DNS ทุกคำขอ
// ใช้เมื่อเครื่องที่วาง proxy ค้นชื่อช้า (อาการ: หน้าเว็บค้าง "กำลังตรวจสอบการเข้าสู่ระบบ…" 30–70 วินาที ทั้งที่ back-end ตอบเร็ว)
// ถ้า IP ของ api.vcnet.com เปลี่ยน ต้องแก้ค่านี้ด้วย · ว่าง = ค้นชื่อตามปกติ
const TARGET_IP = '';
const MAX_BODY = 26214400; // 25 MB — เผื่ออัปโหลดไฟล์ REP (.xls ตัวอย่างราว 1.2 MB) ในรอบถัดไป
// ความลับร่วมกับ back-end: ต้องตรงกับ INTERNAL_PROXY_SECRET ใน .env ปลายทาง · ใส่ค่าจริงบนเซิร์ฟเวอร์เอง
const PROXY_KEY = 'CHANGE-ME-SAME-AS-INTERNAL_PROXY_SECRET';

function fail($status, $message)
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['success' => false, 'message' => $message], JSON_UNESCAPED_UNICODE);
    exit;
}

if (PROXY_KEY === 'CHANGE-ME-SAME-AS-INTERNAL_PROXY_SECRET') {
    error_log('[vc-insure-proxy] ยังไม่ได้ตั้ง PROXY_KEY');
    fail(500, 'ระบบยังตั้งค่าไม่สมบูรณ์ กรุณาติดต่อผู้ดูแล');
}

$method = isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET';
if ($method !== 'GET' && $method !== 'POST') {
    fail(405, 'Method Not Allowed');
}

$url = TARGET;
if (!empty($_SERVER['QUERY_STRING'])) {
    $url .= '?' . $_SERVER['QUERY_STRING'];
}

$body = '';
if ($method === 'POST') {
    $body = (string) file_get_contents('php://input', false, null, 0, MAX_BODY + 1);
    if (strlen($body) > MAX_BODY) {
        fail(413, 'ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป');
    }
}

// ส่งต่อเฉพาะ header ที่ back-end ใช้จริง · X-Forwarded-For เขียนทับด้วย IP จริงของผู้ใช้ (ทิ้งของที่ผู้ใช้ส่งมาเอง ปลอมไม่ได้)
$headers = [
    'X-Forwarded-For: ' . (isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : ''),
    'User-Agent: ' . substr(isset($_SERVER['HTTP_USER_AGENT']) ? $_SERVER['HTTP_USER_AGENT'] : '', 0, 255),
    'X-Internal-Proxy-Key: ' . PROXY_KEY,
];
$incoming = function_exists('getallheaders') ? getallheaders() : [];
foreach ($incoming as $name => $value) {
    $lower = strtolower($name);
    if ($lower === 'authorization' || $lower === 'content-type') {
        $headers[] = $name . ': ' . $value;
    }
}

// เก็บ header ตอบกลับ X-Refresh-Token (token ใหม่ของเซสชัน)
$refreshToken = '';
$onHeader = function ($ch, $line) use (&$refreshToken) {
    if (stripos($line, 'X-Refresh-Token:') === 0) {
        $refreshToken = trim(substr($line, strlen('X-Refresh-Token:')));
    }
    return strlen($line);
};

$ch = curl_init($url);
curl_setopt_array($ch, [
    CURLOPT_CUSTOMREQUEST  => $method,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HEADER         => false,
    CURLOPT_HEADERFUNCTION => $onHeader,
    CURLOPT_HTTPHEADER     => $headers,
    CURLOPT_TIMEOUT        => 60,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_IPRESOLVE      => CURL_IPRESOLVE_V4, // ไม่ลอง IPv6 ก่อน (เครือข่ายภายในที่ไม่มี IPv6 จะรอจนหมดเวลา)
    CURLOPT_NOSIGNAL       => true,
]);
if (TARGET_IP !== '') {
    $u = parse_url(TARGET);
    curl_setopt($ch, CURLOPT_RESOLVE, [$u['host'] . ':' . (isset($u['port']) ? $u['port'] : 80) . ':' . TARGET_IP]);
}
if ($method === 'POST') {
    curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
}
$response = curl_exec($ch);

if ($response === false) {
    error_log('[vc-insure-proxy] เชื่อมต่อ back-end ไม่สำเร็จ: ' . curl_error($ch));
    curl_close($ch);
    fail(502, 'เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองใหม่อีกครั้ง');
}
$status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

http_response_code($status > 0 ? $status : 502);
header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');
if ($refreshToken !== '' && preg_match('/^[A-Za-z0-9._-]+$/', $refreshToken)) {
    header('X-Refresh-Token: ' . $refreshToken);
}
echo $response;
