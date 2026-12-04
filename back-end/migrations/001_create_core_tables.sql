-- ตารางแกนของ VC-Insure: ผู้ใช้/สิทธิ์, บันทึกการใช้งาน (PDPA), ตั้งค่า, รหัส master
-- ทำไมต้องมี: ทุกหน้าในระบบต้องล็อกอิน (insure_app_user) และเปิดดูข้อมูลผู้ป่วยแล้วต้องมีหลักฐาน
-- ย้อนหลัง (insure_audit_log); รหัส C/DENY/กองทุน/สิทธิ เป็นข้อมูลที่ สปสช. เพิ่มเปลี่ยนเรื่อยๆ จึงเก็บเป็น
-- ตารางที่แอดมินแก้ได้ ไม่ฝังในโค้ด (ดู DESIGN.md §5.5 และ §4.1.1)
-- รันซ้ำได้ (IF NOT EXISTS / ON DUPLICATE KEY)
-- กฎตั้งชื่อ: ทุกตารางขึ้นต้นด้วย insure_ (DESIGN.md §6) — migration ถัดไปต้องทำตามนี้

CREATE TABLE IF NOT EXISTS insure_app_user (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    username       VARCHAR(50)     NOT NULL,
    fullname       VARCHAR(150)    NOT NULL DEFAULT '',
    role           ENUM('viewer','staff','lead','admin') NOT NULL DEFAULT 'viewer',
    password_hash  VARCHAR(255)    NOT NULL,
    active         TINYINT(1)      NOT NULL DEFAULT 1,
    -- กันเดารหัสผ่าน: นับครั้งที่ผิดติดกัน แล้วล็อกชั่วคราว (ดู LOGIN_MAX_FAILS ใน .env)
    failed_count   INT UNSIGNED    NOT NULL DEFAULT 0,
    locked_until   DATETIME        NULL,
    last_login_at  DATETIME        NULL,
    created_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_app_user_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ใครทำอะไรกับอะไรเมื่อไร (เข้าสู่ระบบ, แก้ผู้ใช้, แก้รหัส master, ต่อไปคือเปิดดู/ดาวน์โหลดไฟล์ REP)
CREATE TABLE IF NOT EXISTS insure_audit_log (
    id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    actor   VARCHAR(50)     NOT NULL DEFAULT '',
    action  VARCHAR(40)     NOT NULL,
    target  VARCHAR(100)    NOT NULL DEFAULT '',
    detail  TEXT            NULL,
    ip      VARCHAR(45)     NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_audit_at (at),
    KEY idx_audit_actor (actor, at),
    KEY idx_audit_action (action, at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS insure_cfg_setting (
    setting_key    VARCHAR(60)  NOT NULL,
    setting_value  TEXT         NULL,
    updated_by     VARCHAR(50)  NOT NULL DEFAULT '',
    updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- รหัส C (Error Code ตัวเลขใน REP) — seed จาก seed/mas_error_code.json (ฉบับ 2565, แยก description/fix ด้วยสคริปต์ ต้องตรวจทาน)
CREATE TABLE IF NOT EXISTS insure_mas_error_code (
    code         VARCHAR(20)   NOT NULL,
    description  TEXT          NOT NULL,
    fix          TEXT          NULL,
    source       VARCHAR(255)  NOT NULL DEFAULT '',
    updated_by   VARCHAR(50)   NOT NULL DEFAULT '',
    updated_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- รหัส DENY (เช่น H16, D566) — seed จาก seed/mas_deny_code.json (ฉบับ 2564 ไม่มี D566 ต้องให้แอดมินเติม)
CREATE TABLE IF NOT EXISTS insure_mas_deny_code (
    code         VARCHAR(20)   NOT NULL,
    description  TEXT          NOT NULL,
    fix          TEXT          NULL,
    source       VARCHAR(255)  NOT NULL DEFAULT '',
    updated_by   VARCHAR(50)   NOT NULL DEFAULT '',
    updated_at   TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- กองทุนหลัก/ย่อยที่เจอใน REP (HC16/WALKIN_ONE-ID ...) สปสช. ไม่มีตารางทางการ
-- ระบบเติมแถวเองตอนอ่าน REP (seen_count) แล้วให้แอดมินเติมชื่อ/เงื่อนไข
CREATE TABLE IF NOT EXISTS insure_mas_fund_code (
    fund_main      VARCHAR(20)   NOT NULL,
    fund_sub       VARCHAR(60)   NOT NULL DEFAULT '',
    name           VARCHAR(200)  NOT NULL DEFAULT '',
    conditions     TEXT          NULL,
    source         VARCHAR(255)  NOT NULL DEFAULT '',
    seen_count     INT UNSIGNED  NOT NULL DEFAULT 0,
    first_seen_at  DATETIME      NULL,
    last_seen_at   DATETIME      NULL,
    updated_by     VARCHAR(50)   NOT NULL DEFAULT '',
    updated_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (fund_main, fund_sub)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- สิทธิหลัก/ย่อยที่ระบบรู้จัก (UCS, SSS, OFC ...) scheme_sub ว่าง = ระดับสิทธิหลัก
CREATE TABLE IF NOT EXISTS insure_mas_scheme (
    scheme_main            VARCHAR(10)   NOT NULL,
    scheme_sub             VARCHAR(30)   NOT NULL DEFAULT '',
    name                   VARCHAR(200)  NOT NULL,
    payer                  VARCHAR(100)  NOT NULL DEFAULT '',
    deadline_rule_default  VARCHAR(255)  NOT NULL DEFAULT '',
    updated_by             VARCHAR(50)   NOT NULL DEFAULT '',
    updated_at             TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (scheme_main, scheme_sub)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO insure_mas_scheme (scheme_main, scheme_sub, name, payer, deadline_rule_default) VALUES
    ('UCS', '', 'หลักประกันสุขภาพแห่งชาติ (บัตรทอง)', 'สปสช.', 'ส่งภายใน 31 ธ.ค. ของปีงบประมาณถัดไป (ปีงบ 2569 = 31 ธ.ค. 69)'),
    ('WEL', '', 'พบใน REP คู่กับ UCS — ยังไม่มีคำอธิบายในเอกสารที่หาได้ (รอแอดมินระบุ)', 'สปสช.', ''),
    ('SSS', '', 'ประกันสังคม', 'สำนักงานประกันสังคม', 'ผู้ป่วยในค่าใช้จ่ายสูง AdjRW>=2: ส่ง AIPN ภายใน 2 เดือนถัดจากเดือนที่จำหน่าย'),
    ('OFC', '', 'สวัสดิการรักษาพยาบาลข้าราชการ (กรมบัญชีกลาง)', 'กรมบัญชีกลาง', 'ตามรอบตัดข้อมูลของ สกส. (ต้องยืนยัน)'),
    ('LGO', '', 'ข้าราชการองค์กรปกครองส่วนท้องถิ่น (อปท.)', 'กรมบัญชีกลาง/อปท.', ''),
    ('BKK', '', 'ข้าราชการกรุงเทพมหานคร', 'กรุงเทพมหานคร', ''),
    ('FWF', '', 'ประกันสุขภาพคนต่างด้าว (กระทรวงสาธารณสุข)', 'กระทรวงสาธารณสุข', 'ภายใน 30 วัน (เอกสาร 2559 ต้องยืนยันกับ สสจ.)')
ON DUPLICATE KEY UPDATE scheme_main = scheme_main;

-- สิทธิ (pttype) ที่ดึงจาก HOSxP แล้วให้แอดมินจับคู่เป็นสิทธิหลัก/ย่อย (DESIGN.md §4.1.1)
CREATE TABLE IF NOT EXISTS insure_cfg_pttype_map (
    pttype            VARCHAR(20)   NOT NULL,
    his_name          VARCHAR(255)  NOT NULL DEFAULT '',
    his_hipdata_code  VARCHAR(20)   NOT NULL DEFAULT '',
    his_isuse         TINYINT(1)    NULL,
    visit_count_90d   INT UNSIGNED  NOT NULL DEFAULT 0,
    scheme_main       VARCHAR(10)   NOT NULL DEFAULT '',
    scheme_sub        VARCHAR(30)   NOT NULL DEFAULT '',
    track             TINYINT(1)    NOT NULL DEFAULT 0,
    deadline_rule     VARCHAR(255)  NOT NULL DEFAULT '',
    map_status        ENUM('unmapped','guess','confirmed') NOT NULL DEFAULT 'unmapped',
    first_seen_at     DATETIME      NULL,
    last_seen_at      DATETIME      NULL,
    mapped_by         VARCHAR(50)   NOT NULL DEFAULT '',
    mapped_at         DATETIME      NULL,
    PRIMARY KEY (pttype),
    KEY idx_pttype_status (map_status),
    KEY idx_pttype_scheme (scheme_main, scheme_sub)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
