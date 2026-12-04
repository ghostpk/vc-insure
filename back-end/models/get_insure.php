<?php

/**
 * การอ่านข้อมูล (อ่านอย่างเดียว) — คืน array เสมอ ไม่ echo ไม่ตั้ง header (นั่นหน้าที่ controller)
 * ทุกเมธอดครอบ try/catch(PDOException) แล้ว error_log + ข้อความกลางๆ ห้ามส่ง SQL error ออกไป
 */
class getInsureData
{
    /** ชนิดรหัส → ชื่อตาราง (allowlist: ชื่อตารางต่อ SQL ตรงๆ ได้เฉพาะค่าในนี้) */
    public const CODE_TABLES = [
        'error' => 'insure_mas_error_code',
        'deny'  => 'insure_mas_deny_code',
    ];

    private PDO $conn;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** ตรวจว่าฐานข้อมูลตอบได้ (ใช้กับ endpoint health ที่ไม่ต้องล็อกอิน — คืนแค่ ok/ไม่ ok) */
    public function getHealth(): array
    {
        try {
            $this->conn->query('SELECT 1');
            return ['success' => true, 'data' => ['db' => true]];
        } catch (PDOException $e) {
            error_log('VC-Insure health failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'ฐานข้อมูลไม่พร้อมใช้งาน'];
        }
    }

    /**
     * ผู้ใช้ที่ล็อกอินอยู่ ณ ตอนนี้ — อ่านจากฐานทุก request เพื่อให้การปิดบัญชี/เปลี่ยนบทบาท
     * มีผลทันที ไม่ต้องรอให้ token หมดอายุ (คืน null ถ้าไม่พบหรือถูกปิด)
     */
    public function getActiveUser(string $username): ?array
    {
        try {
            $stmt = $this->conn->prepare(
                'SELECT id, username, fullname, role, auth_source FROM insure_app_user WHERE username = :u AND active = 1 LIMIT 1'
            );
            $stmt->execute(['u' => $username]);
            $row = $stmt->fetch();
            return $row ?: null;
        } catch (PDOException $e) {
            error_log('VC-Insure getActiveUser failed: ' . $e->getMessage());
            return null;
        }
    }

    /**
     * ค้นรหัส C / DENY
     *
     * @param string      $kind   'error' | 'deny' | 'all'
     * @param string|null $search ข้อความค้น (ตรงกับรหัสขึ้นต้น หรืออยู่ในคำอธิบาย/วิธีแก้)
     */
    public function getCodes(string $kind, ?string $search, int $limit, int $offset): array
    {
        $kinds = $kind === 'all' ? array_keys(self::CODE_TABLES) : [$kind];
        foreach ($kinds as $k) {
            if (!isset(self::CODE_TABLES[$k])) {
                return ['success' => false, 'message' => 'ชนิดรหัสไม่ถูกต้อง'];
            }
        }

        $limit  = max(1, min(200, $limit));
        $offset = max(0, $offset);
        $search = $search !== null ? trim($search) : '';

        try {
            $parts  = [];
            $params = [];
            foreach ($kinds as $i => $k) {
                $table = self::CODE_TABLES[$k]; // มาจาก allowlist ด้านบนเท่านั้น
                $sql   = "SELECT '{$k}' AS kind, code, description, fix, source, updated_by, updated_at FROM {$table}";
                if ($search !== '') {
                    $sql .= " WHERE (code LIKE :c{$i} OR description LIKE :d{$i} OR fix LIKE :f{$i})";
                    $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search) . '%';
                    $params["c{$i}"] = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search) . '%';
                    $params["d{$i}"] = $like;
                    $params["f{$i}"] = $like;
                }
                $parts[] = $sql;
            }
            $union = implode(' UNION ALL ', $parts);

            $count = $this->conn->prepare("SELECT COUNT(*) FROM ({$union}) t");
            $count->execute($params);
            $total = (int) $count->fetchColumn();

            // รหัสตัวเลข (C) เรียงตามตัวเลข รหัสตัวอักษร (DENY) เรียงตามตัวอักษร
            $stmt = $this->conn->prepare(
                "SELECT * FROM ({$union}) t ORDER BY kind, (code REGEXP '^[0-9]+$') DESC, CAST(code AS UNSIGNED), code LIMIT {$limit} OFFSET {$offset}"
            );
            $stmt->execute($params);

            return ['success' => true, 'data' => ['items' => $stmt->fetchAll(), 'total' => $total]];
        } catch (PDOException $e) {
            error_log('VC-Insure getCodes failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรหัส'];
        }
    }

    /** จำนวนรหัสในแต่ละชนิด + จำนวนที่แอดมินแก้เอง (แสดงหัวหน้าค้นรหัส) */
    public function getCodeSummary(): array
    {
        try {
            $out = [];
            foreach (self::CODE_TABLES as $kind => $table) {
                $row = $this->conn->query(
                    "SELECT COUNT(*) AS total, SUM(updated_by <> '') AS edited FROM {$table}"
                )->fetch();
                $out[$kind] = ['total' => (int) $row['total'], 'edited' => (int) $row['edited']];
            }
            return ['success' => true, 'data' => $out];
        } catch (PDOException $e) {
            error_log('VC-Insure getCodeSummary failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรหัส'];
        }
    }

    /** รายชื่อผู้ใช้ทั้งหมด (ไม่คืน password_hash) — locked = ใส่รหัสผิดเกินกำหนดภายในช่วงล็อก */
    public function getUsers(): array
    {
        $maxFails = max(1, Config::getInt('LOGIN_MAX_FAILS', 5));
        $lockMin  = max(1, Config::getInt('LOGIN_LOCK_MINUTES', 15));
        try {
            $stmt = $this->conn->prepare(
                'SELECT u.id, u.username, u.officer_id, u.fullname, u.role, u.auth_source, u.active, u.last_login_at, u.created_at,
                        (SELECT COUNT(*) FROM insure_login_fail f
                          WHERE f.username = LOWER(u.username) AND f.at > DATE_SUB(NOW(), INTERVAL :m MINUTE)) >= :mx AS locked
                 FROM insure_app_user u ORDER BY u.active DESC, u.username'
            );
            $stmt->execute(['m' => $lockMin, 'mx' => $maxFails]);
            $rows = $stmt->fetchAll();
            foreach ($rows as &$r) {
                $r['id']         = (int) $r['id'];
                $r['officer_id'] = $r['officer_id'] === null ? null : (int) $r['officer_id'];
                $r['active']     = (bool) $r['active'];
                $r['locked']     = (bool) $r['locked'];
            }
            return ['success' => true, 'data' => $rows];
        } catch (PDOException $e) {
            error_log('VC-Insure getUsers failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรายชื่อผู้ใช้'];
        }
    }

    /** บันทึกการใช้งานล่าสุด (เฉพาะแอดมิน) — รองรับแบ่งหน้า limit/offset */
    public function getAuditLog(int $limit = 25, int $offset = 0): array
    {
        $limit = max(1, min(200, $limit));
        $offset = max(0, $offset);
        try {
            $total = (int) $this->conn->query('SELECT COUNT(*) FROM insure_audit_log')->fetchColumn();
            $rows = $this->conn->query(
                "SELECT id, at, actor, action, target, detail, ip FROM insure_audit_log ORDER BY id DESC LIMIT {$limit} OFFSET {$offset}"
            )->fetchAll();
            return ['success' => true, 'data' => ['items' => $rows, 'total' => $total]];
        } catch (PDOException $e) {
            error_log('VC-Insure getAuditLog failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านบันทึกการใช้งาน'];
        }
    }
}
