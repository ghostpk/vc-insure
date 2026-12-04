<?php
/**
 * นำเข้ารหัส C / DENY จาก ../seed/*.json เข้าตาราง insure_mas_error_code / insure_mas_deny_code
 *
 *   php bin/import_seed.php
 *
 * รันซ้ำได้: แถวที่แอดมินแก้เองแล้ว (updated_by ไม่ว่าง) จะไม่ถูกเขียนทับ
 * หมายเหตุ: ไฟล์ seed เป็นฉบับเก่า (C ฉบับ 2565, DENY ฉบับ 2564) และแยก "ความหมาย/วิธีแก้"
 * ด้วยสคริปต์ จึงต้องมีคนตรวจทานก่อนใช้เป็นคู่มือ
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../connect.php'; // ได้ $conn

$sets = [
    'insure_mas_error_code' => __DIR__ . '/../../seed/mas_error_code.json',
    'insure_mas_deny_code'  => __DIR__ . '/../../seed/mas_deny_code.json',
];

foreach ($sets as $table => $path) {
    $data = is_readable($path) ? json_decode((string) file_get_contents($path), true) : null;
    if (!is_array($data) || !isset($data['items']) || !is_array($data['items'])) {
        fwrite(STDERR, "อ่านไฟล์ seed ไม่ได้: $path\n");
        exit(1);
    }

    $source = mb_substr((string) ($data['source'] ?? 'seed'), 0, 255);

    // $table มาจากรายการคงที่ด้านบนเท่านั้น
    $stmt = $conn->prepare(
        "INSERT INTO {$table} (code, description, fix, source) VALUES (:c, :d, :f, :s)
         ON DUPLICATE KEY UPDATE
            description = IF(updated_by = '', VALUES(description), description),
            fix         = IF(updated_by = '', VALUES(fix), fix),
            source      = IF(updated_by = '', VALUES(source), source)"
    );

    $conn->beginTransaction();
    $n = 0;
    foreach ($data['items'] as $item) {
        $code = strtoupper(trim((string) ($item['code'] ?? '')));
        $desc = trim((string) ($item['description'] ?? ''));
        if ($code === '' || $desc === '') {
            continue;
        }
        $fix = isset($item['fix']) && trim((string) $item['fix']) !== '' ? trim((string) $item['fix']) : null;
        $stmt->execute(['c' => $code, 'd' => $desc, 'f' => $fix, 's' => $source]);
        $n++;
    }
    $conn->commit();

    $total = (int) $conn->query("SELECT COUNT(*) FROM {$table}")->fetchColumn();
    echo "$table: นำเข้า $n รายการ (ในตารางมีทั้งหมด $total)\n";
}
