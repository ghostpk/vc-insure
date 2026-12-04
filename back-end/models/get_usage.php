<?php

/**
 * สถิติและประวัติการเข้าใช้งาน (เฉพาะ superadmin — controller ตรวจสิทธิ์) อ่านอย่างเดียว
 */
class getUsageData
{
    private const FAIL_ACTIONS = "'login_failed','login_not_listed','login_denied'";

    private PDO $conn;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** เงื่อนไข "เซสชันที่ยังใช้งานอยู่ตอนนี้" ตรงกับกติกาตัดเซสชัน (ช่วงว่าง + เพดานรวม) */
    private function activeSql(): string
    {
        $idle = max(1, Config::getInt('SESSION_IDLE_MINUTES', 60));
        $max  = max(1, Config::getInt('SESSION_MAX_HOURS', 8));
        return "(ended_at IS NULL AND last_seen_at > DATE_SUB(NOW(), INTERVAL {$idle} MINUTE) AND login_at > DATE_SUB(NOW(), INTERVAL {$max} HOUR))";
    }

    /** @param array<string,mixed> $rows */
    private function byDate(array $rows, string $key): array
    {
        $out = [];
        foreach ($rows as $r) {
            $out[$r['d']] = (int) $r[$key];
        }
        return $out;
    }

    /** ภาพรวม + กราฟรายวัน/รายชั่วโมง + ผู้ใช้/การกระทำที่ใช้มากสุด ย้อนหลัง $days วัน (7–90) */
    public function getStats(int $days): array
    {
        $days  = max(7, min(90, $days));
        $since = 'DATE_SUB(CURDATE(), INTERVAL ' . ($days - 1) . ' DAY)';
        $active = $this->activeSql();
        $fail   = self::FAIL_ACTIONS;

        try {
            $one = fn (string $sql) => (int) $this->conn->query($sql)->fetchColumn();
            $summary = [
                'active_now'     => $one("SELECT COUNT(*) FROM insure_session WHERE {$active}"),
                'active_users'   => $one("SELECT COUNT(DISTINCT username) FROM insure_session WHERE {$active}"),
                'logins_today'   => $one('SELECT COUNT(*) FROM insure_session WHERE login_at >= CURDATE()'),
                'users_today'    => $one('SELECT COUNT(DISTINCT username) FROM insure_session WHERE login_at >= CURDATE()'),
                'users_7d'       => $one('SELECT COUNT(DISTINCT username) FROM insure_session WHERE login_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY)'),
                'users_30d'      => $one('SELECT COUNT(DISTINCT username) FROM insure_session WHERE login_at >= DATE_SUB(CURDATE(), INTERVAL 29 DAY)'),
                'failed_today'   => $one("SELECT COUNT(*) FROM insure_audit_log WHERE action IN ({$fail}) AND at >= CURDATE()"),
                'requests_today' => $one('SELECT COUNT(*) FROM insure_access_log WHERE at >= CURDATE()'),
            ];

            $logins = $this->byDate($this->conn->query(
                "SELECT DATE(login_at) AS d, COUNT(*) AS c FROM insure_session WHERE login_at >= {$since} GROUP BY d"
            )->fetchAll(), 'c');
            $users = $this->byDate($this->conn->query(
                "SELECT DATE(login_at) AS d, COUNT(DISTINCT username) AS c FROM insure_session WHERE login_at >= {$since} GROUP BY d"
            )->fetchAll(), 'c');
            $reqs = $this->byDate($this->conn->query(
                "SELECT DATE(at) AS d, COUNT(*) AS c FROM insure_access_log WHERE at >= {$since} GROUP BY d"
            )->fetchAll(), 'c');
            $fails = $this->byDate($this->conn->query(
                "SELECT DATE(at) AS d, COUNT(*) AS c FROM insure_audit_log WHERE action IN ({$fail}) AND at >= {$since} GROUP BY d"
            )->fetchAll(), 'c');

            $daily = [];
            for ($i = $days - 1; $i >= 0; $i--) {
                $d = date('Y-m-d', strtotime("-{$i} day"));
                $daily[] = [
                    'date' => $d, 'logins' => $logins[$d] ?? 0, 'users' => $users[$d] ?? 0,
                    'requests' => $reqs[$d] ?? 0, 'failed' => $fails[$d] ?? 0,
                ];
            }

            $hours = array_fill(0, 24, 0);
            foreach ($this->conn->query(
                "SELECT HOUR(at) AS h, COUNT(*) AS c FROM insure_access_log WHERE at >= {$since} GROUP BY h"
            )->fetchAll() as $r) {
                $hours[(int) $r['h']] = (int) $r['c'];
            }
            $hourly = [];
            foreach ($hours as $h => $c) {
                $hourly[] = ['hour' => $h, 'requests' => $c];
            }

            $topUsers = $this->conn->query(
                "SELECT s.username, COALESCE(u.fullname, '') AS fullname, COUNT(*) AS logins,
                        SUM(s.request_count) AS requests, MAX(s.last_seen_at) AS last_seen,
                        SUM(TIMESTAMPDIFF(MINUTE, s.login_at, s.last_seen_at)) AS minutes
                 FROM insure_session s LEFT JOIN insure_app_user u ON u.username = s.username
                 WHERE s.login_at >= {$since} GROUP BY s.username, u.fullname
                 ORDER BY requests DESC, logins DESC LIMIT 10"
            )->fetchAll();
            foreach ($topUsers as &$t) {
                $t['logins'] = (int) $t['logins'];
                $t['requests'] = (int) $t['requests'];
                $t['minutes'] = (int) $t['minutes'];
            }
            unset($t);

            $topActions = $this->conn->query(
                "SELECT action, COUNT(*) AS requests, COUNT(DISTINCT username) AS users
                 FROM insure_access_log WHERE at >= {$since} GROUP BY action ORDER BY requests DESC LIMIT 12"
            )->fetchAll();
            foreach ($topActions as &$a) {
                $a['requests'] = (int) $a['requests'];
                $a['users'] = (int) $a['users'];
            }
            unset($a);

            return ['success' => true, 'data' => [
                'days' => $days, 'summary' => $summary, 'daily' => $daily, 'hourly' => $hourly,
                'top_users' => $topUsers, 'top_actions' => $topActions,
                'session_rules' => [
                    'idle_minutes' => max(1, Config::getInt('SESSION_IDLE_MINUTES', 60)),
                    'max_hours'    => max(1, Config::getInt('SESSION_MAX_HOURS', 8)),
                    'retention_days' => max(30, Config::getInt('ACCESS_LOG_RETENTION_DAYS', 365)),
                ],
            ]];
        } catch (PDOException $e) {
            error_log('VC-Insure getStats failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านสถิติการใช้งาน'];
        }
    }

    /** ประวัติการเข้าสู่ระบบล่าสุด (ไม่คืน sid) กรองตามผู้ใช้ได้ */
    public function getSessions(?string $username, int $limit): array
    {
        $limit  = max(1, min(200, $limit));
        $active = $this->activeSql();
        $idle   = max(1, Config::getInt('SESSION_IDLE_MINUTES', 60));
        try {
            $sql = "SELECT s.username, COALESCE(u.fullname, '') AS fullname, s.login_at, s.last_seen_at, s.ended_at, s.end_reason,
                           s.ip, s.user_agent, s.request_count,
                           ({$active}) AS is_active,
                           (s.last_seen_at < DATE_SUB(NOW(), INTERVAL {$idle} MINUTE)) AS is_idle
                    FROM insure_session s LEFT JOIN insure_app_user u ON u.username = s.username";
            $params = [];
            if ($username !== null && $username !== '') {
                $sql .= ' WHERE s.username = :u';
                $params['u'] = $username;
            }
            $stmt = $this->conn->prepare($sql . " ORDER BY s.login_at DESC LIMIT {$limit}");
            $stmt->execute($params);
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                // สถานะ: active ใช้งานอยู่ · logout ออกเอง · idle/max ถูกตัด · (เซสชันที่ไม่ได้ปิดแต่เลยเวลาแล้ว = นับเป็น idle)
                if ($r['is_active']) {
                    $r['status'] = 'active';
                } elseif ($r['end_reason'] !== '') {
                    $r['status'] = $r['end_reason'];
                } else {
                    $r['status'] = $r['is_idle'] ? 'idle' : 'max';
                }
                $r['request_count'] = (int) $r['request_count'];
                unset($r['is_active'], $r['is_idle']);
            }
            return ['success' => true, 'data' => $rows];
        } catch (PDOException $e) {
            error_log('VC-Insure getSessions failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านประวัติการเข้าใช้งาน'];
        }
    }
}
