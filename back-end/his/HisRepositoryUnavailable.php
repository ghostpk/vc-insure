<?php
require_once __DIR__ . '/HisRepository.php';

/**
 * null object ของ HIS: ใช้เมื่อยังไม่ได้ตั้งค่า HOSXP_DB_* ใน .env
 * ทุกเมธอดโยน PDOException ตอน "เรียกใช้จริง" เท่านั้น เพื่อให้ endpoint ที่ไม่ได้ใช้ HIS ทำงานต่อได้
 */
class HisRepositoryUnavailable implements HisRepository
{
    private string $reason;

    public function __construct(string $reason)
    {
        $this->reason = $reason;
    }

    public function reason(): string
    {
        return $this->reason;
    }

    public function verifyUser(string $username, string $password): ?array
    {
        throw new PDOException($this->reason);
    }

    public function findUser(string $username): ?array
    {
        throw new PDOException($this->reason);
    }

    public function searchUsers(string $term, int $limit = 30): array
    {
        throw new PDOException($this->reason);
    }

    public function getPttypeList(int $visitDays = 90): array
    {
        throw new PDOException($this->reason);
    }

    public function getOpdVisits(string $from, string $to, array $pttypes): array
    {
        throw new PDOException($this->reason);
    }

    public function getOpdCharges(string $from, string $to): array
    {
        throw new PDOException($this->reason);
    }

    public function getIncomeNames(): array
    {
        throw new PDOException($this->reason);
    }

    public function getOpdPaySplit(string $from, string $to): array
    {
        throw new PDOException($this->reason);
    }

    public function getPatients(array $hns): array
    {
        throw new PDOException($this->reason);
    }

    public function getOpdSpecialItems(string $from, string $to, array $icodes): array
    {
        throw new PDOException($this->reason);
    }

    public function getItemNames(array $icodes): array
    {
        throw new PDOException($this->reason);
    }

    public function getVisitsByVn(array $vns): array
    {
        throw new PDOException($this->reason);
    }

    public function getVisitDetail(string $vn): array
    {
        throw new PDOException($this->reason);
    }
}
