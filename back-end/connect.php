<?php

/**
 * สร้างตัวแปร global ที่ทุก model ใช้:
 *   $conn     PDO ของฐานข้อมูลแอป — ต่อไม่ได้ = 503 แล้วจบ request (ไปต่อไม่ได้จริงๆ)
 *   $hisRepo  repository ของ HIS (HOSxP) — ต่อแบบ lazy ต่อไม่ได้ = โยน PDOException เฉพาะตอนเรียกใช้จริง
 *
 * ทำไม HIS ล้มแล้วห้าม exit: endpoint ที่ไม่ได้ใช้ HIS (รหัส master, อัปโหลด REP; ล็อกอินบัญชี local)
 * ต้องยังทำงานได้ แม้ HOSxP slave จะดับหรือยังไม่ได้ตั้งค่า
 */

require_once __DIR__ . '/Config.php';
require_once __DIR__ . '/his/HisRepository.php';
require_once __DIR__ . '/his/HisRepositoryUnavailable.php';
require_once __DIR__ . '/his/HisRepositoryHosxp.php';

/**
 * เปิด PDO พร้อม connect timeout (กันค้าง 60–127 วินาทีเมื่อปลายทางโดน firewall ดรอป packet)
 *
 * @throws PDOException
 */
function vcInsureOpenPdo(string $host, string $port, string $name, string $user, string $pass, string $charset): PDO
{
    $dsn = "mysql:host={$host};port={$port};dbname={$name};charset={$charset}";
    return new PDO($dsn, $user, $pass, [
        PDO::ATTR_TIMEOUT            => max(1, Config::getInt('DB_CONNECT_TIMEOUT', 5)),
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
    ]);
}

try {
    $conn = vcInsureOpenPdo(
        (string) Config::get('DB_HOST', 'localhost'),
        (string) Config::get('DB_PORT', '3306'),
        (string) Config::get('DB_NAME', 'vc_insure'),
        (string) Config::get('DB_USER', ''),
        (string) Config::get('DB_PASS', ''),
        (string) Config::get('DB_CHARSET', 'utf8mb4')
    );
} catch (PDOException $e) {
    // ห้ามส่งข้อความ error ดิบกลับไป (มี host/user) — log ไว้ฝั่งเซิร์ฟเวอร์เท่านั้น
    error_log('VC-Insure app DB connect failed: ' . $e->getMessage());
    if (PHP_SAPI !== 'cli') {
        http_response_code(503);
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'message' => 'ระบบฐานข้อมูลไม่พร้อมใช้งาน กรุณาลองใหม่ภายหลัง'], JSON_UNESCAPED_UNICODE);
    } else {
        fwrite(STDERR, "ต่อฐานข้อมูลแอปไม่ได้ ตรวจไฟล์ .env (ดูรายละเอียดใน error log)\n");
    }
    exit(1);
}

// HIS (HOSxP): ต่อแบบ lazy — เปิดการเชื่อมต่อตอนเรียกใช้จริงครั้งแรก ไม่ใช่ทุก request
// (กัน request ปกติต้องรอ connect timeout เมื่อ HOSxP ดับ) $conn_his จึงเป็น null เสมอ ใช้ผ่าน $hisRepo เท่านั้น
// driver: HOSXP_DB_DRIVER = pgsql | mysql · ไม่ตั้ง = เดาจากพอร์ต (5432 = PostgreSQL ที่เหลือ = MySQL)
$conn_his = null;
$hisHost  = (string) Config::get('HOSXP_DB_HOST', '');
if ($hisHost !== '') {
    $hisPort   = (string) Config::get('HOSXP_DB_PORT', '');
    $hisDriver = strtolower((string) Config::get('HOSXP_DB_DRIVER', ''));
    if ($hisDriver !== 'pgsql' && $hisDriver !== 'mysql') {
        $hisDriver = $hisPort === '5432' ? 'pgsql' : 'mysql';
    }
    $hisRepo = new HisRepositoryHosxp(static function () use ($hisHost, $hisPort, $hisDriver): PDO {
        $name = (string) Config::get('HOSXP_DB_NAME', 'hosxp');
        $user = (string) Config::get('HOSXP_DB_USER', '');
        $pass = (string) Config::get('HOSXP_DB_PASS', '');
        if ($hisDriver === 'mysql') {
            return vcInsureOpenPdo($hisHost, $hisPort !== '' ? $hisPort : '3306', $name, $user, $pass, 'utf8mb4');
        }
        if (!extension_loaded('pdo_pgsql')) {
            throw new PDOException('PHP ยังไม่ได้เปิดส่วนขยาย pdo_pgsql (HOSxP ที่ใช้ PostgreSQL ต้องใช้)');
        }
        $pdo = new PDO(
            "pgsql:host={$hisHost};port=" . ($hisPort !== '' ? $hisPort : '5432') . ";dbname={$name};options='--client_encoding=UTF8'",
            $user,
            $pass,
            [
                PDO::ATTR_TIMEOUT            => max(1, Config::getInt('DB_CONNECT_TIMEOUT', 5)),
                PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            ]
        );
        // กัน query หนักค้างบน HIS (เซิร์ฟเวอร์ HIS ไม่ใช่ของเรา) และบังคับอ่านอย่างเดียว
        $pdo->exec('SET statement_timeout = 20000');
        $pdo->exec('SET default_transaction_read_only = on');
        return $pdo;
    }, $hisDriver);
} else {
    $hisRepo = new HisRepositoryUnavailable('ยังไม่ได้ตั้งค่าการเชื่อมต่อ HOSxP (HOSXP_DB_* ใน .env)');
}
