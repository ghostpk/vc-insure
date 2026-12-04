<?php
/**
 * รัน migrations/NNN_*.sql ที่ยังไม่เคยรัน เรียงตามเลขลำดับ (บันทึกไว้ในตาราง insure_schema_migrations)
 *
 *   php bin/migrate.php            รันที่ค้าง
 *   php bin/migrate.php --status   ดูว่ารันอะไรไปแล้ว
 *
 * migration ต้องรันซ้ำได้ (IF NOT EXISTS / ON DUPLICATE KEY) เผื่อรันครึ่งทางแล้วพัง
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../connect.php'; // ได้ $conn

$conn->exec(
    'CREATE TABLE IF NOT EXISTS insure_schema_migrations (
        filename   VARCHAR(190) NOT NULL PRIMARY KEY,
        applied_at TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'
);

$done  = $conn->query('SELECT filename FROM insure_schema_migrations')->fetchAll(PDO::FETCH_COLUMN);
$files = glob(__DIR__ . '/../migrations/*.sql');
sort($files);

if (in_array('--status', $argv, true)) {
    foreach ($files as $f) {
        echo (in_array(basename($f), $done, true) ? '[รันแล้ว] ' : '[ค้าง]    ') . basename($f) . "\n";
    }
    exit(0);
}

$ran = 0;
foreach ($files as $file) {
    $name = basename($file);
    if (in_array($name, $done, true)) {
        continue;
    }

    // ตัดบรรทัดคอมเมนต์ล้วนออก แล้วแยกคำสั่งด้วย ; ท้ายบรรทัด (ไฟล์ migration ห้ามมี ; กลางข้อความ)
    $sql = preg_replace('/^\s*--.*$/m', '', (string) file_get_contents($file));
    $statements = preg_split('/;\s*(?:\r?\n|$)/', $sql);

    // กฎตั้งชื่อ (DESIGN.md §6): ตารางที่สร้าง/เปลี่ยนชื่อต้องขึ้นต้นด้วย insure_ — เช็คก่อนรันคำสั่งใดๆ
    if (preg_match_all('/\b(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|RENAME\s+TABLE\s+\S+\s+TO)\s+`?(\w+)`?/i', $sql, $mm)) {
        foreach ($mm[1] as $tbl) {
            if (strpos($tbl, 'insure_') !== 0) {
                echo "ไม่รัน $name: ตาราง `$tbl` ต้องขึ้นต้นด้วย insure_\n";
                exit(1);
            }
        }
    }

    echo "รัน $name ... ";
    try {
        foreach ($statements as $stmt) {
            $stmt = trim($stmt);
            if ($stmt !== '') {
                $conn->exec($stmt);
            }
        }
        $ins = $conn->prepare('INSERT INTO insure_schema_migrations (filename) VALUES (:f)');
        $ins->execute(['f' => $name]);
        echo "เสร็จ\n";
        $ran++;
    } catch (PDOException $e) {
        echo "ล้มเหลว\n" . $e->getMessage() . "\n";
        exit(1);
    }
}

echo $ran === 0 ? "ไม่มี migration ค้าง\n" : "รันเสร็จ $ran ไฟล์\n";
