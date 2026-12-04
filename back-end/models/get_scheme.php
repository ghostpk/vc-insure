<?php

/**
 * อ่านการตั้งค่าสิทธิการรักษา: รายการสิทธิหลัก/ย่อย และการจับคู่ pttype ของ HOSxP (DESIGN.md §4.1.1)
 * อ่านอย่างเดียว คืน array เสมอ
 */
class getSchemeData
{
    public const MAP_STATUS = ['unmapped', 'guess', 'confirmed'];

    private PDO $conn;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** สิทธิหลัก/ย่อยที่ระบบรู้จัก (ใช้เป็นตัวเลือกตอนจับคู่) */
    public function getSchemes(): array
    {
        try {
            $rows = $this->conn->query(
                'SELECT scheme_main, scheme_sub, name, payer, deadline_rule_default, updated_by, updated_at
                 FROM insure_mas_scheme ORDER BY scheme_main, scheme_sub'
            )->fetchAll();
            return ['success' => true, 'data' => $rows];
        } catch (PDOException $e) {
            error_log('VC-Insure getSchemes failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านรายการสิทธิ'];
        }
    }

    /**
     * รายการ pttype ที่ดึงจาก HOSxP พร้อมสิทธิที่จับคู่ไว้
     *
     * @param string      $status all | unmapped | guess | confirmed
     * @param string|null $search ค้นจากรหัส pttype / ชื่อสิทธิ / hipdata_code
     * @param bool        $hideInactive true = ซ่อนสิทธิที่เลิกใช้ใน HOSxP (isuse=N) และไม่มี visit ใน 90 วัน
     *                    (ค่าเริ่มต้น = แสดงทั้งหมด — HOSxP ของ รพ. มีสิทธิเลิกใช้เกินครึ่ง ให้ผู้ใช้เลือกซ่อนเอง)
     * @param ?string     $scheme กรองตาม "สิทธิในระบบนี้" (scheme_main เช่น UCS) · '-' = ยังไม่ระบุสิทธิ · ว่าง = ทุกสิทธิ
     * เรียงตามรหัส pttype (ตัวเลขก่อนตัวอักษร) · แบ่งหน้าด้วย $limit/$offset (คืน total ของชุดที่กรองแล้ว)
     */
    public function getPttypeMap(string $status, ?string $search, bool $hideInactive = false, int $limit = 50, int $offset = 0, ?string $scheme = null, ?string $group = null): array
    {
        // group = 'inactive' → เฉพาะ "กลุ่มยกเลิกใช้" (HOSxP ตั้ง isuse = N) ไม่สนตัวเลือกซ่อน
        if ($group !== null && $group !== '' && $group !== 'inactive') {
            return ['success' => false, 'message' => 'กลุ่มไม่ถูกต้อง'];
        }
        $onlyInactive = $group === 'inactive';
        // เลิกใช้จริง = ผู้ดูแลตั้งเอง (inactive_override) ถ้าไม่ได้ตั้งให้ตาม HOSxP (isuse = N)
        $inact = 'COALESCE(inactive_override, IF(his_isuse = 0, 1, 0))';
        if ($onlyInactive) {
            $hideInactive = false;
        }
        $scheme = $scheme === null ? '' : trim($scheme);
        if ($scheme !== '' && $scheme !== '-' && !preg_match('/^[A-Za-z0-9]{1,10}$/', $scheme)) {
            return ['success' => false, 'message' => 'สิทธิที่เลือกไม่ถูกต้อง'];
        }
        $limit  = max(10, min(200, $limit));
        $offset = max(0, $offset);
        $includeInactive = !$hideInactive;
        if ($status !== 'all' && !in_array($status, self::MAP_STATUS, true)) {
            return ['success' => false, 'message' => 'สถานะไม่ถูกต้อง'];
        }
        $active = $includeInactive ? '1 = 1' : "{$inact} = 0";
        try {
            $sql    = 'SELECT pttype, his_name, his_hipdata_code, his_isuse, visit_count_90d, scheme_main, scheme_sub,
                              track, inactive_override, ' . $inact . ' AS inactive, deadline_rule, map_status, last_seen_at, mapped_by, mapped_at
                       FROM insure_cfg_pttype_map WHERE ' . $active;
            $params = [];
            if ($status !== 'all') {
                $sql .= ' AND map_status = :st';
                $params['st'] = $status;
            }
            if ($onlyInactive) {
                $sql .= " AND {$inact} = 1";
            }
            if ($scheme === '-') {
                $sql .= " AND scheme_main = ''";
            } elseif ($scheme !== '') {
                $sql .= ' AND scheme_main = :sm';
                $params['sm'] = strtoupper($scheme);
            }
            $search = $search === null ? '' : trim($search);
            if ($search !== '') {
                $like = '%' . str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $search) . '%';
                $sql .= ' AND (pttype LIKE :a OR his_name LIKE :b OR his_hipdata_code LIKE :c)';
                $params += ['a' => $like, 'b' => $like, 'c' => $like];
            }
            $countStmt = $this->conn->prepare('SELECT COUNT(*) FROM (' . $sql . ') t');
            $countStmt->execute($params);
            $total = (int) $countStmt->fetchColumn();

            $sql .= " ORDER BY pttype ASC LIMIT {$limit} OFFSET {$offset}";
            $stmt = $this->conn->prepare($sql);
            $stmt->execute($params);
            $items = $stmt->fetchAll();
            foreach ($items as &$r) {
                $r['track']           = (bool) $r['track'];
                $r['inactive']        = (bool) $r['inactive'];
                $r['inactive_override'] = $r['inactive_override'] === null ? null : (int) $r['inactive_override'];
                $r['his_isuse']       = $r['his_isuse'] === null ? null : (int) $r['his_isuse'];
                $r['visit_count_90d'] = (int) $r['visit_count_90d'];
            }

            $counts = ['unmapped' => 0, 'guess' => 0, 'confirmed' => 0, 'tracked' => 0, 'last_sync' => null];
            // จำนวนในกลุ่มยกเลิกใช้ (isuse = N) ทั้งหมด ไม่ขึ้นกับตัวกรองอื่น — ไว้แสดงบนแท็บ
            $counts['inactive'] = (int) $this->conn->query("SELECT COUNT(*) FROM insure_cfg_pttype_map WHERE {$inact} = 1")->fetchColumn();
            $counts['hidden_inactive'] = 0;
            if (!$includeInactive) {
                $counts['hidden_inactive'] = (int) $this->conn->query(
                    'SELECT COUNT(*) FROM insure_cfg_pttype_map WHERE NOT ' . $active
                )->fetchColumn();
            }
            foreach ($this->conn->query(
                'SELECT map_status, COUNT(*) AS c, SUM(track) AS t, MAX(last_seen_at) AS ls FROM insure_cfg_pttype_map WHERE ' . $active . ' GROUP BY map_status'
            )->fetchAll() as $c) {
                $counts[$c['map_status']] = (int) $c['c'];
                $counts['tracked']       += (int) $c['t'];
                if ($c['ls'] !== null && ($counts['last_sync'] === null || $c['ls'] > $counts['last_sync'])) {
                    $counts['last_sync'] = $c['ls'];
                }
            }
            return ['success' => true, 'data' => ['items' => $items, 'total' => $total, 'counts' => $counts]];
        } catch (PDOException $e) {
            error_log('VC-Insure getPttypeMap failed: ' . $e->getMessage());
            return ['success' => false, 'message' => 'เกิดข้อผิดพลาดในการอ่านการจับคู่สิทธิ'];
        }
    }
}
