-- ประวัติการเข้าใช้งาน: เซสชัน (ใครเข้าเมื่อไร นานเท่าไร ออกเพราะอะไร) + บันทึกทุกคำขอที่ผ่านด่านล็อกอิน (ทำอะไร)
-- ใช้ทำหน้า "สถิติการใช้งาน" (เฉพาะ superadmin) และตรวจย้อนหลัง · ไม่เก็บข้อมูลผู้ป่วย เก็บแค่ชื่อผู้ใช้ การกระทำ และ IP
-- เก็บตามค่า ACCESS_LOG_RETENTION_DAYS ใน .env (ค่าเริ่มต้น 365 วัน) — ล้างเองตอนมีคนเข้าสู่ระบบ

-- 1 แถวต่อ 1 การเข้าสู่ระบบ · sid คือรหัสเซสชันที่ฝังใน token (สุ่ม 128 บิต) การออกจากระบบ/หมดเวลาทำให้ token ใบนั้นใช้ไม่ได้ทันที
CREATE TABLE IF NOT EXISTS insure_session (
    sid            CHAR(32)        NOT NULL,
    username       VARCHAR(50)     NOT NULL,
    login_at       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_seen_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ended_at       DATETIME        NULL,
    end_reason     VARCHAR(10)     NOT NULL DEFAULT '',
    ip             VARCHAR(45)     NOT NULL DEFAULT '',
    user_agent     VARCHAR(255)    NOT NULL DEFAULT '',
    request_count  INT UNSIGNED    NOT NULL DEFAULT 0,
    PRIMARY KEY (sid),
    KEY idx_session_user (username, login_at),
    KEY idx_session_login (login_at),
    KEY idx_session_seen (last_seen_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 1 แถวต่อ 1 คำขอ (action = ค่า ?p= เช่น codes, users, pttype_save) ไม่รวมการตรวจ token ตอนเปิดแอป (me)
CREATE TABLE IF NOT EXISTS insure_access_log (
    id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    at        DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sid       CHAR(32)        NOT NULL DEFAULT '',
    username  VARCHAR(50)     NOT NULL,
    action    VARCHAR(40)     NOT NULL,
    method    VARCHAR(6)      NOT NULL DEFAULT '',
    status    SMALLINT        NOT NULL DEFAULT 0,
    ip        VARCHAR(45)     NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_access_at (at),
    KEY idx_access_user (username, at),
    KEY idx_access_action (action, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
