<?php
/**
 * เพิ่ม/แก้ผู้ใช้จากบรรทัดคำสั่ง (ใช้ตั้งผู้ดูแลสูงสุดคนแรก หรือกู้บัญชี)
 *
 *   php bin/create_user.php <username> <role> "<ชื่อ-สกุล>" [--local]
 *
 * ค่าเริ่มต้น = บัญชีที่ใช้รหัสผ่าน HOSxP (ไม่มีรหัสผ่านในระบบนี้ แค่ "เพิ่มชื่อ" ให้เข้าได้)
 * --local = บัญชีสำรองที่ใช้รหัสผ่านในระบบนี้ (กรณี HOSxP ล่ม) อ่านรหัสผ่านจากตัวแปร VCINS_NEW_PASSWORD
 * ถ้าไม่มีจะถามทาง stdin (ไม่รับทาง argument เพราะจะไปค้างใน history/รายการโปรเซส)
 * ถ้ามีผู้ใช้ชื่อนี้อยู่แล้ว = ตั้งบทบาท/วิธียืนยันตัวตนใหม่ เปิดบัญชี และล้างการล็อก
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../connect.php';
require_once __DIR__ . '/../models/post_insure.php';

$args     = array_values(array_filter($argv, static fn ($a) => $a !== '--local'));
$local    = in_array('--local', $argv, true);
$username = $args[1] ?? '';
$role     = $args[2] ?? '';
$fullname = $args[3] ?? $username;

if (!preg_match('/^[A-Za-z0-9._-]{3,50}$/', $username) || !in_array($role, postInsureData::ROLES, true)) {
    fwrite(STDERR, "วิธีใช้: php bin/create_user.php <username> <viewer|staff|lead|admin|superadmin> \"<ชื่อ-สกุล>\" [--local]\n");
    exit(1);
}

$hash = null;
if ($local) {
    $password = (string) getenv('VCINS_NEW_PASSWORD');
    if ($password === '') {
        fwrite(STDOUT, "รหัสผ่านใหม่ (อย่างน้อย 10 ตัวอักษร; ข้อความที่พิมพ์จะมองเห็นบนหน้าจอ): ");
        $password = rtrim((string) fgets(STDIN), "\r\n");
    }
    if (($problem = postInsureData::passwordProblem($password)) !== null) {
        fwrite(STDERR, $problem . "\n");
        exit(1);
    }
    $hash = password_hash($password, PASSWORD_DEFAULT);
}

$stmt = $conn->prepare(
    'INSERT INTO insure_app_user (username, fullname, role, auth_source, password_hash, active) VALUES (:u, :f, :r, :s, :h, 1)
     ON DUPLICATE KEY UPDATE fullname = VALUES(fullname), role = VALUES(role), auth_source = VALUES(auth_source),
                             password_hash = VALUES(password_hash), active = 1'
);
$stmt->execute(['u' => $username, 'f' => $fullname, 'r' => $role, 's' => $local ? 'local' : 'his', 'h' => $hash]);
$conn->prepare('DELETE FROM insure_login_fail WHERE username = :u')->execute(['u' => mb_strtolower($username)]);

(new postInsureData($conn, $hisRepo))->audit('cli', 'user_cli_upsert', $username, ['role' => $role, 'source' => $local ? 'local' : 'his']);
echo "บันทึกผู้ใช้ $username ($role, " . ($local ? 'รหัสผ่านในระบบ' : 'รหัสผ่าน HOSxP') . ") เรียบร้อย\n";
