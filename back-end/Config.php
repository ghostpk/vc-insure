<?php

/**
 * ตัวอ่านค่าคอนฟิกกลางของระบบ VC-Insure
 *
 * ลำดับการค้นหาค่า (ตัวแรกที่เจอชนะ):
 *   1. Environment variable จริงของเครื่อง/เว็บเซิร์ฟเวอร์
 *   2. $_ENV / $_SERVER
 *   3. ไฟล์ .env ที่วางไว้ในโฟลเดอร์ back-end
 *   4. ค่า default ที่ส่งเข้ามา
 *
 * ทำแบบนี้เพื่อให้ความลับ (รหัสผ่าน DB / JWT secret) อยู่นอกโค้ด
 * และเปลี่ยนค่าตามเครื่องที่ deploy ได้โดยไม่ต้องแก้ไฟล์ .php เลย
 */
class Config
{
    /** @var array<string,string>|null ค่าที่อ่านจากไฟล์ .env (อ่านครั้งเดียวแล้วจำไว้) */
    private static $envFile = null;

    /** อ่านและแปลงไฟล์ .env เก็บไว้ในหน่วยความจำ */
    private static function loadEnvFile(): void
    {
        if (self::$envFile !== null) {
            return;
        }

        self::$envFile = [];
        $path = __DIR__ . '/.env';

        if (!is_readable($path)) {
            return;
        }

        $lines = file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if ($lines === false) {
            return;
        }

        foreach ($lines as $line) {
            $line = trim($line);

            // ข้ามบรรทัดว่างและคอมเมนต์
            if ($line === '' || $line[0] === '#' || $line[0] === ';') {
                continue;
            }

            // รองรับรูปแบบ export KEY=VALUE
            if (strpos($line, 'export ') === 0) {
                $line = substr($line, 7);
            }

            $pos = strpos($line, '=');
            if ($pos === false) {
                continue;
            }

            $key = trim(substr($line, 0, $pos));
            $value = trim(substr($line, $pos + 1));

            // ตัดเครื่องหมายคำพูดครอบค่าออก (ถ้ามี)
            $len = strlen($value);
            if ($len >= 2) {
                $first = $value[0];
                $last = $value[$len - 1];
                if (($first === '"' && $last === '"') || ($first === "'" && $last === "'")) {
                    $value = substr($value, 1, -1);
                }
            }

            if ($key !== '') {
                self::$envFile[$key] = $value;
            }
        }
    }

    public static function get(string $key, $default = null)
    {
        $env = getenv($key);
        if ($env !== false && $env !== '') {
            return $env;
        }

        if (isset($_ENV[$key]) && $_ENV[$key] !== '') {
            return $_ENV[$key];
        }

        if (isset($_SERVER[$key]) && $_SERVER[$key] !== '') {
            return $_SERVER[$key];
        }

        self::loadEnvFile();
        if (isset(self::$envFile[$key]) && self::$envFile[$key] !== '') {
            return self::$envFile[$key];
        }

        return $default;
    }

    public static function getInt(string $key, int $default = 0): int
    {
        $value = self::get($key, null);
        if ($value === null || $value === '') {
            return $default;
        }
        return (int) $value;
    }

    /** อ่านค่าแบบ boolean รองรับ true/1/yes/on */
    public static function getBool(string $key, bool $default = false): bool
    {
        $value = self::get($key, null);
        if ($value === null || $value === '') {
            return $default;
        }
        return in_array(strtolower((string) $value), ['1', 'true', 'yes', 'on'], true);
    }
}
