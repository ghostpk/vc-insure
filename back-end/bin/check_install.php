<?php
/**
 * ตรวจการติดตั้งบนเซิร์ฟเวอร์ — รันหลังอัปโหลดโค้ด หรือเมื่อ API ตอบ 500
 *
 *   php bin/check_install.php
 *
 * ตรวจ: เวอร์ชัน/ส่วนขยาย PHP, ไฟล์ครบไหม, ค่าใน .env (ไม่พิมพ์ค่าลับ), ต่อฐานข้อมูลแอป, migration ค้างไหม,
 * ต่อ HOSxP (ตรวจแค่ว่ามีตาราง opduser/pttype ไม่อ่านข้อมูล), สิทธิ์เขียนโฟลเดอร์ storage
 * ออกรหัส 1 ถ้ามีข้อใดไม่ผ่าน (✗) — ⚠ คือคำเตือน ไม่ทำให้ล้ม
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

$root = dirname(__DIR__);
$fail = 0;
$line = static function (string $mark, string $text) { echo "  {$mark} {$text}\n"; };
$ok   = static function (string $t) use ($line) { $line('✓', $t); };
$warn = static function (string $t) use ($line) { $line('⚠', $t); };
$bad  = static function (string $t) use ($line, &$fail) { $fail++; $line('✗', $t); };

echo "== PHP\n";
PHP_VERSION_ID >= 70400 ? $ok('PHP ' . PHP_VERSION . ' (รองรับ 7.4 ขึ้นไป)') : $bad('PHP ' . PHP_VERSION . ' — ต้องเป็น 7.4 ขึ้นไป');
echo '  ℹ SAPI ' . PHP_SAPI . ' — ตัวนี้คือ PHP ของ CLI; Apache อาจใช้คนละเวอร์ชัน (api.vcnet.com ใช้ 7.4.33) ให้ดู "php" ใน ?p=health ตอนเปิด APP_DEBUG' . "\n";
foreach (['pdo', 'pdo_mysql', 'mbstring', 'openssl', 'json'] as $ext) {
    extension_loaded($ext) ? $ok("ส่วนขยาย {$ext}") : $bad("ไม่มีส่วนขยาย {$ext}");
}

echo "== ไฟล์ (อัปโหลดครบไหม)\n";
$required = [
    'index.php', 'router.php', 'Config.php', 'Crypto.php', 'connect.php', 'InsureController.php',
    'src/JWT.php', 'src/Key.php', 'src/ExpiredException.php', 'src/BeforeValidException.php', 'src/SignatureInvalidException.php',
    'his/HisRepository.php', 'his/HisRepositoryHosxp.php', 'his/HisRepositoryUnavailable.php',
    'models/get_insure.php', 'models/post_insure.php', 'models/get_scheme.php', 'models/post_scheme.php',
    'models/get_usage.php', 'models/post_access.php', 'models/RepReader.php', 'models/get_case.php', 'models/fund_rules.php', 'models/audit_rules.php', 'models/case_change.php', 'models/adp_config.php', 'models/sync_his.php', 'models/match_rep.php', 'models/post_rep.php', 'models/get_rep.php', 'src/XlsBiff.php',
    'migrations/001_create_core_tables.sql', 'migrations/002_his_login_superadmin.sql', 'migrations/003_session_and_access_log.sql', 'migrations/004_rep_tables.sql', 'migrations/005_pttype_inactive_override.sql', 'migrations/006_claim_case.sql', 'migrations/007_case_pay_split.sql', 'migrations/008_case_adp_flags.sql', 'migrations/009_cfg_adp_item.sql', 'migrations/010_case_secondary_dx.sql', 'migrations/011_case_change_log.sql', 'migrations/012_user_officer_id.sql',
    'bin/migrate.php', 'bin/import_seed.php', 'bin/create_user.php',
];
$missing = 0;
foreach ($required as $f) {
    if (!is_file("{$root}/{$f}")) {
        $bad("ไม่พบไฟล์ {$f}");
        $missing++;
    }
}
if ($missing === 0) {
    $ok('ไฟล์ครบ ' . count($required) . ' ไฟล์');
    // ไวยากรณ์ไฟล์ PHP ทั้งหมด (จับไฟล์ที่อัปโหลดขาด/ค้างครึ่งทาง หรือใช้ไวยากรณ์ที่ PHP เวอร์ชันนี้ไม่รองรับ)
    $php = PHP_BINARY;
    $broken = 0;
    foreach ($required as $f) {
        if (substr($f, -4) !== '.php') continue;
        $out = [];
        exec(escapeshellarg($php) . ' -l ' . escapeshellarg("{$root}/{$f}") . ' 2>&1', $out, $code);
        if ($code !== 0) {
            $bad("ไวยากรณ์ไม่ผ่าน {$f}: " . trim(implode(' ', $out)));
            $broken++;
        }
    }
    if ($broken === 0) $ok('ไวยากรณ์ PHP ผ่านทุกไฟล์');
}

echo "== ค่าใน .env (ไม่แสดงค่า)\n";
require_once "{$root}/Config.php";
is_file("{$root}/.env") ? $ok('พบไฟล์ .env') : $warn('ไม่พบไฟล์ .env (ใช้ environment variable ของเครื่องแทนได้)');
foreach (['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASS', 'CID_ENC_KEY', 'CID_HASH_KEY'] as $k) {
    Config::get($k, '') !== '' ? $ok("{$k} ตั้งแล้ว") : $bad("{$k} ยังไม่ตั้ง");
}
strlen((string) Config::get('JWT_SECRET', '')) >= 32 ? $ok('JWT_SECRET ยาวพอ (≥ 32)') : $bad('JWT_SECRET ไม่ตั้งหรือสั้นกว่า 32 ตัวอักษร');
Config::getBool('APP_DEBUG', false) ? $warn('APP_DEBUG=true — production ต้องเป็น false') : $ok('APP_DEBUG=false');
Config::get('INTERNAL_PROXY_SECRET', '') !== '' ? $ok('INTERNAL_PROXY_SECRET ตั้งแล้ว (เรียกตรงต้องมี header X-Internal-Proxy-Key)') : $warn('INTERNAL_PROXY_SECRET ว่าง — ไม่มีด่าน proxy สำหรับ login/health');
if (Config::get('JWT_TTL_MINUTES', '') !== '') $warn('JWT_TTL_MINUTES เลิกใช้แล้ว (ใช้ SESSION_MAX_HOURS / SESSION_IDLE_MINUTES) ลบทิ้งได้');
$ok('เซสชัน: ใช้งานรวม ' . Config::getInt('SESSION_MAX_HOURS', 8) . ' ชม. · ตัดเมื่อไม่ใช้งาน ' . Config::getInt('SESSION_IDLE_MINUTES', 60) . ' นาที');

echo "== ฐานข้อมูลของแอป\n";
$pdo = null;
if (extension_loaded('pdo_mysql')) {
    try {
        $pdo = new PDO(
            'mysql:host=' . Config::get('DB_HOST', 'localhost') . ';port=' . Config::get('DB_PORT', '3306') . ';dbname=' . Config::get('DB_NAME', '') . ';charset=utf8mb4',
            (string) Config::get('DB_USER', ''), (string) Config::get('DB_PASS', ''),
            [PDO::ATTR_TIMEOUT => 5, PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]
        );
        $ok('ต่อฐานข้อมูลแอปได้ (' . Config::get('DB_NAME') . ')');
    } catch (PDOException $e) {
        $bad('ต่อฐานข้อมูลแอปไม่ได้: ' . preg_replace('/password=\S+/i', 'password=***', $e->getMessage()));
        $warn('MySQL แยกสิทธิตามโฮสต์ต้นทาง: เครื่องเดียวกับ DB ต้องใช้ DB_HOST=localhost และ user@localhost');
    }
}
if ($pdo) {
    $have = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
    $need = ['insure_app_user', 'insure_audit_log', 'insure_cfg_setting', 'insure_mas_error_code', 'insure_mas_deny_code', 'insure_mas_fund_code',
             'insure_mas_scheme', 'insure_cfg_pttype_map', 'insure_login_fail', 'insure_session', 'insure_access_log', 'insure_rep_file', 'insure_claim_result', 'insure_claim_result_item', 'insure_claim_case', 'insure_cfg_adp_item', 'insure_claim_case_charge', 'insure_mas_income', 'insure_sync_log', 'insure_schema_migrations'];
    $lack = array_diff($need, $have);
    if ($lack) {
        $bad('ยังไม่มีตาราง: ' . implode(', ', $lack) . ' → รัน php bin/migrate.php');
    } else {
        $ok('ตารางของระบบครบ ' . count($need) . ' ตาราง');
    }
    $done = in_array('insure_schema_migrations', $have, true) ? $pdo->query('SELECT filename FROM insure_schema_migrations')->fetchAll(PDO::FETCH_COLUMN) : [];
    $pending = array_diff(array_map('basename', glob("{$root}/migrations/*.sql") ?: []), $done);
    $pending ? $bad('migration ที่ยังไม่รัน: ' . implode(', ', $pending) . ' → php bin/migrate.php') : $ok('migration รันครบแล้ว');
    if (in_array('insure_app_user', $have, true)) {
        $cols = $pdo->query('SHOW COLUMNS FROM insure_app_user')->fetchAll(PDO::FETCH_COLUMN);
        in_array('auth_source', $cols, true) ? $ok('insure_app_user มีคอลัมน์ auth_source (migration 002)') : $bad('insure_app_user ยังเป็นโครงสร้างเก่า → รัน migration 002');
        $n = (int) $pdo->query("SELECT COUNT(*) FROM insure_app_user WHERE role = 'superadmin' AND active = 1")->fetchColumn();
        $n > 0 ? $ok("มีผู้ดูแลสูงสุด {$n} บัญชี") : $bad('ไม่มีผู้ดูแลสูงสุดที่เปิดใช้งาน → php bin/create_user.php <username> superadmin "ชื่อ-สกุล" --local');
    }
}

echo "== HOSxP (HIS)\n";
$hisHost = (string) Config::get('HOSXP_DB_HOST', '');
if ($hisHost === '') {
    $warn('ยังไม่ได้ตั้ง HOSXP_DB_HOST — ล็อกอินด้วยรหัส HIS ไม่ได้ (เข้าได้เฉพาะบัญชีสำรอง local)');
} else {
    $port   = (string) Config::get('HOSXP_DB_PORT', '');
    $driver = strtolower((string) Config::get('HOSXP_DB_DRIVER', ''));
    if ($driver !== 'pgsql' && $driver !== 'mysql') {
        $driver = $port === '5432' ? 'pgsql' : 'mysql';
    }
    $ok("HOSxP: driver {$driver} พอร์ต " . ($port ?: '(ค่าเริ่มต้น)'));
    $ext = $driver === 'pgsql' ? 'pdo_pgsql' : 'pdo_mysql';
    if (!extension_loaded($ext)) {
        $bad("ไม่มีส่วนขยาย {$ext} — ต่อ HOSxP ไม่ได้ (Ubuntu: sudo apt install php-pgsql แล้ว restart apache2)");
    } else {
        try {
            $dsn = $driver === 'pgsql'
                ? "pgsql:host={$hisHost};port=" . ($port ?: '5432') . ';dbname=' . Config::get('HOSXP_DB_NAME', 'hosxp') . ";options='--client_encoding=UTF8'"
                : "mysql:host={$hisHost};port=" . ($port ?: '3306') . ';dbname=' . Config::get('HOSXP_DB_NAME', 'hosxp') . ';charset=utf8mb4';
            $his = new PDO($dsn, (string) Config::get('HOSXP_DB_USER', ''), (string) Config::get('HOSXP_DB_PASS', ''), [PDO::ATTR_TIMEOUT => 5, PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
            $ok('ต่อ HOSxP ได้');
            foreach (['opduser', 'pttype', 'ovst'] as $tb) {
                try {
                    $his->query("SELECT 1 FROM {$tb} WHERE 1 = 0");
                    $ok("อ่านตาราง {$tb} ได้");
                } catch (PDOException $e) {
                    $bad("อ่านตาราง {$tb} ไม่ได้ (สิทธิ SELECT?)");
                }
            }
        } catch (PDOException $e) {
            $bad('ต่อ HOSxP ไม่ได้: ' . preg_replace('/password=\S+/i', 'password=***', $e->getMessage()));
        }
    }
}

echo "== อื่นๆ\n";
$storage = "{$root}/storage";
is_dir($storage) && is_writable($storage) ? $ok('โฟลเดอร์ storage เขียนได้ (ไฟล์ REP)') : $warn('โฟลเดอร์ storage ไม่มีหรือเขียนไม่ได้ — ต้องแก้ก่อนเปิดอัปโหลด REP (รอบ S1)');

echo $fail === 0 ? "\nผ่านทั้งหมด\n" : "\nไม่ผ่าน {$fail} รายการ (✗) — แก้แล้วรันซ้ำ\n";
exit($fail === 0 ? 0 : 1);
