<?php

require_once __DIR__ . '/Config.php';

/**
 * เข้ารหัส/ถอดรหัสเลขบัตรประชาชนของผู้ป่วย
 *
 * แนวคิด:
 *   - ในฐานข้อมูลไม่เก็บเลขบัตรเป็นตัวเลขล้วน แต่เก็บ 2 ค่าคู่กัน
 *       cid_enc  = เลขเต็มที่เข้ารหัส AES-256-GCM (ถอดกลับได้ถ้ามีคีย์)
 *       cid_hash = HMAC-SHA256 ของเลขเดิม (ถอดกลับไม่ได้ ใช้ค้นหา/กันซ้ำ)
 *   - ต้องมี hash แยกต่างหาก เพราะ AES-GCM ใส่ IV สุ่มทุกครั้ง
 *     เลขเดียวกันจึงได้ ciphertext ไม่ซ้ำกัน ค้นหาด้วย WHERE ตรง ๆ ไม่ได้
 *
 * คีย์อยู่ในไฟล์ .env (CID_ENC_KEY, CID_HASH_KEY)
 * ถ้าคีย์หายหรือถูกเปลี่ยน จะถอดเลขบัตรที่บันทึกไว้เดิมกลับมาไม่ได้อีก
 */
class Crypto
{
    const CIPHER = 'aes-256-gcm';

    /** อ่านคีย์จาก .env — รองรับทั้งแบบ base64 และข้อความธรรมดา */
    private static function key(string $name): string
    {
        $raw = (string) Config::get($name, '');
        if ($raw === '') {
            throw new RuntimeException("ยังไม่ได้ตั้งค่า $name ในไฟล์ .env");
        }

        // ถ้าเป็น base64 ที่ถอดได้ 32 ไบต์พอดี ให้ใช้ค่าที่ถอดแล้ว
        $decoded = base64_decode($raw, true);
        if ($decoded !== false && strlen($decoded) === 32) {
            return $decoded;
        }

        // ไม่งั้นย่อยข้อความให้ได้ความยาว 32 ไบต์เสมอ
        return hash('sha256', $raw, true);
    }

    /** ลบอักขระที่ไม่ใช่ตัวเลขออก เหลือเฉพาะตัวเลขของบัตรประชาชน */
    public static function normalizeCid($cid): string
    {
        return preg_replace('/\D/', '', (string) $cid);
    }

    /**
     * เข้ารหัสเลขบัตร คืนค่าเป็นสตริงพร้อมบันทึกลงคอลัมน์ cid_enc
     * รูปแบบ: v1: + base64(iv . tag . ciphertext)
     */
    public static function encryptCid(string $cid): string
    {
        $cid = self::normalizeCid($cid);
        $iv  = random_bytes(12);
        $tag = '';

        $cipher = openssl_encrypt(
            $cid,
            self::CIPHER,
            self::key('CID_ENC_KEY'),
            OPENSSL_RAW_DATA,
            $iv,
            $tag
        );

        if ($cipher === false) {
            throw new RuntimeException('เข้ารหัสเลขบัตรประชาชนไม่สำเร็จ');
        }

        return 'v1:' . base64_encode($iv . $tag . $cipher);
    }

    /** ถอดรหัสกลับเป็นเลขบัตร คืน null ถ้าถอดไม่ได้ (คีย์ผิด/ข้อมูลเสีย) */
    public static function decryptCid($stored)
    {
        $stored = (string) $stored;
        if ($stored === '') {
            return null;
        }

        // เผื่อข้อมูลเก่าที่ยังเป็นเลขล้วน 13 หลัก (ก่อนย้ายมาเข้ารหัส)
        if (preg_match('/^\d{13}$/', $stored)) {
            return $stored;
        }

        if (strpos($stored, 'v1:') !== 0) {
            return null;
        }

        $blob = base64_decode(substr($stored, 3), true);
        if ($blob === false || strlen($blob) < 29) {
            return null;
        }

        $iv     = substr($blob, 0, 12);
        $tag    = substr($blob, 12, 16);
        $cipher = substr($blob, 28);

        $plain = openssl_decrypt(
            $cipher,
            self::CIPHER,
            self::key('CID_ENC_KEY'),
            OPENSSL_RAW_DATA,
            $iv,
            $tag
        );

        return $plain === false ? null : $plain;
    }

    /** ลายนิ้วมือของเลขบัตร ใช้ค้นหาและเป็น unique key */
    public static function hashCid(string $cid): string
    {
        return hash_hmac('sha256', self::normalizeCid($cid), self::key('CID_HASH_KEY'));
    }

    /**
     * ปิดบังเลขบัตรสำหรับแสดงบนหน้าจอ
     * เก็บหลักแรกกับ 4 หลักท้ายไว้พอให้ตรวจสอบตัวตนได้ เช่น 3-XXXX-XXXXX-74-5
     */
    public static function maskCid($cid): string
    {
        $cid = self::normalizeCid($cid);
        if (strlen($cid) !== 13) {
            return '';
        }

        return $cid[0] . '-XXXX-XXXXX-' . substr($cid, 10, 2) . '-' . $cid[12];
    }

    /** จัดรูปเลขบัตรเต็มเป็น X-XXXX-XXXXX-XX-X */
    public static function formatCid($cid): string
    {
        $cid = self::normalizeCid($cid);
        if (strlen($cid) !== 13) {
            return $cid;
        }

        return sprintf(
            '%s-%s-%s-%s-%s',
            substr($cid, 0, 1),
            substr($cid, 1, 4),
            substr($cid, 5, 5),
            substr($cid, 10, 2),
            substr($cid, 12, 1)
        );
    }
}
