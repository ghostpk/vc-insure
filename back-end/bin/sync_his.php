<?php
/**
 * ดึงเคส OPD จาก HOSxP (อ่านอย่างเดียว) ของสิทธิที่ตั้งให้ติดตามเบิก แล้วจับคู่กับผล REP
 *
 *   php bin/sync_his.php                       ย้อนหลัง 7 วัน (ค่าเริ่มต้น)
 *   php bin/sync_his.php --days=45             ย้อนหลัง N วัน (ไม่เกิน 62)
 *   php bin/sync_his.php --from=2026-11-01 --to=2026-11-15
 *
 * ตั้งเวลารันซ้ำได้ด้วย cron/Task Scheduler: ทุก 15 นาที (--days=7) และรอบกลางคืน (--days=45) ตาม DESIGN §4.4
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../connect.php';
require_once __DIR__ . '/../models/post_insure.php';
require_once __DIR__ . '/../models/sync_his.php';

$opt = [];
foreach (array_slice($argv, 1) as $a) {
    if (preg_match('/^--(\w+)=(.*)$/', $a, $m)) {
        $opt[$m[1]] = $m[2];
    }
}
if (isset($opt['from'], $opt['to'])) {
    $from = $opt['from'];
    $to = $opt['to'];
} else {
    $days = max(1, min(syncHisData::MAX_DAYS_CLI, (int) ($opt['days'] ?? 7)));
    $to = date('Y-m-d');
    $from = date('Y-m-d', strtotime('-' . ($days - 1) . ' days'));
}

@set_time_limit(0);
$r = (new syncHisData($conn, $hisRepo, new postInsureData($conn, $hisRepo)))->run($from, $to, 'cli', '', syncHisData::MAX_DAYS_CLI);
echo ($r['success'] ? '' : 'ล้มเหลว: ') . $r['message'] . "\n";
exit($r['success'] ? 0 : 1);
