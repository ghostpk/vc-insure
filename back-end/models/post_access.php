<?php

/**
 * เซสชันและบันทึกการเข้าใช้งาน — คืน array/ค่า ไม่ echo ไม่ตั้ง header
 * ล้มเหลวแล้วต้องไม่ทำให้งานหลักล้ม (บันทึกการใช้งานเป็นของแถม) ยกเว้นการตรวจว่าเซสชันยังใช้ได้ไหม
 */
class postSessionData
{
    private PDO $conn;

    public function __construct(PDO $conn)
    {
        $this->conn = $conn;
    }

    /** เปิดเซสชันใหม่ตอนเข้าสู่ระบบ คืน sid (สุ่ม 128 บิต) หรือ null ถ้าบันทึกไม่ได้ */
    public function startSession(string $username, string $ip, string $userAgent): ?string
    {
        try {
            $sid = bin2hex(random_bytes(16));
            $this->conn->prepare(
                'INSERT INTO insure_session (sid, username, ip, user_agent) VALUES (:s, :u, :ip, :ua)'
            )->execute([
                's' => $sid, 'u' => mb_substr($username, 0, 50),
                'ip' => mb_substr($ip, 0, 45), 'ua' => mb_substr($userAgent, 0, 255),
            ]);
            $this->purgeOld();
            return $sid;
        } catch (Throwable $e) {
            error_log('VC-Insure startSession failed: ' . $e->getMessage());
            return null;
        }
    }

    /**
     * เซสชันนี้ยังเปิดอยู่และเป็นของผู้ใช้นี้ไหม (ออกจากระบบ/หมดเวลาแล้ว = ไม่)
     * คืน null ถ้าไม่ผ่าน, true ถ้าผ่าน · ฐานล่ม = โยน PDOException ให้ผู้เรียกตอบ 500 (ไม่ใช่ 401)
     */
    public function isOpen(string $sid, string $username): bool
    {
        if (!preg_match('/^[0-9a-f]{32}$/', $sid)) {
            return false;
        }
        $q = $this->conn->prepare('SELECT 1 FROM insure_session WHERE sid = :s AND username = :u AND ended_at IS NULL');
        $q->execute(['s' => $sid, 'u' => $username]);
        return (bool) $q->fetchColumn();
    }

    /** ปิดเซสชัน reason: logout | idle | max | revoked (ไม่ทับเซสชันที่ปิดไปแล้ว) */
    public function endSession(string $sid, string $reason): void
    {
        try {
            $this->conn->prepare(
                "UPDATE insure_session SET ended_at = NOW(), end_reason = :r WHERE sid = :s AND ended_at IS NULL"
            )->execute(['r' => $reason, 's' => $sid]);
        } catch (Throwable $e) {
            error_log('VC-Insure endSession failed: ' . $e->getMessage());
        }
    }

    /** บันทึก 1 คำขอ + ขยับ "ใช้งานล่าสุด" ของเซสชัน ($log = false สำหรับ me: นับเป็นการใช้งานแต่ไม่ลงสถิติ) */
    public function recordAccess(string $sid, string $username, string $action, string $method, int $status, string $ip, bool $log = true): void
    {
        try {
            $this->conn->prepare(
                'UPDATE insure_session SET last_seen_at = NOW(), request_count = request_count + 1 WHERE sid = :s'
            )->execute(['s' => $sid]);
            if ($log) {
                $this->conn->prepare(
                    'INSERT INTO insure_access_log (sid, username, action, method, status, ip) VALUES (:s, :u, :a, :m, :st, :ip)'
                )->execute([
                    's' => $sid, 'u' => mb_substr($username, 0, 50), 'a' => mb_substr($action, 0, 40),
                    'm' => mb_substr($method, 0, 6), 'st' => $status, 'ip' => mb_substr($ip, 0, 45),
                ]);
            }
        } catch (Throwable $e) {
            error_log('VC-Insure recordAccess failed: ' . $e->getMessage());
        }
    }

    /** ล้างข้อมูลเก่าเกินกำหนด (แบ่งก้อนเล็กๆ ไม่ให้ล็อกตารางนาน) */
    private function purgeOld(): void
    {
        $days = max(30, Config::getInt('ACCESS_LOG_RETENTION_DAYS', 365));
        $this->conn->prepare("DELETE FROM insure_access_log WHERE at < DATE_SUB(NOW(), INTERVAL {$days} DAY) LIMIT 5000")->execute();
        $this->conn->prepare("DELETE FROM insure_session WHERE login_at < DATE_SUB(NOW(), INTERVAL {$days} DAY) LIMIT 5000")->execute();
    }
}
