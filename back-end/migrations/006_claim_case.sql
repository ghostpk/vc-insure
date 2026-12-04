-- เคส OPD ที่ดึงจาก HOSxP (สิทธิที่ตั้งให้ "ติดตามเบิก") + จับคู่กับผล REP · ตารางขึ้นต้น insure_ · ไม่เก็บชื่อ-สกุล เก็บเลขบัตรแบบเข้ารหัส
-- 1 แถวต่อ 1 visit (vn) · status: pending = ยังไม่มีผล REP · อื่นๆ คัดลอกจากผล REP ล่าสุด (passed / partial / denied / error)

CREATE TABLE IF NOT EXISTS insure_claim_case (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    case_type      VARCHAR(4)      NOT NULL DEFAULT 'OP',
    vn             VARCHAR(20)     NOT NULL,
    hn             VARCHAR(20)     NOT NULL DEFAULT '',
    an             VARCHAR(20)     NOT NULL DEFAULT '',
    pid_enc        VARCHAR(255)    NOT NULL DEFAULT '',
    pid_hash       CHAR(64)        NOT NULL DEFAULT '',
    sex            CHAR(1)         NOT NULL DEFAULT '',
    age_y          SMALLINT        NULL,
    service_dt     DATETIME        NOT NULL,
    pttype         VARCHAR(4)      NOT NULL DEFAULT '',
    scheme_main    VARCHAR(10)     NOT NULL DEFAULT '',
    scheme_sub     VARCHAR(30)     NOT NULL DEFAULT '',
    hospmain       VARCHAR(10)     NOT NULL DEFAULT '',
    hospsub        VARCHAR(10)     NOT NULL DEFAULT '',
    dept           VARCHAR(10)     NOT NULL DEFAULT '',
    spclty         VARCHAR(4)      NOT NULL DEFAULT '',
    pdx            VARCHAR(10)     NOT NULL DEFAULT '',
    income_total   DECIMAL(12,2)   NOT NULL DEFAULT 0,
    uc_money       DECIMAL(12,2)   NOT NULL DEFAULT 0,
    paid_money     DECIMAL(12,2)   NOT NULL DEFAULT 0,
    auth_code      VARCHAR(20)     NOT NULL DEFAULT '',
    claim_code     VARCHAR(30)     NOT NULL DEFAULT '',
    ucae_code      VARCHAR(4)      NOT NULL DEFAULT '',
    project_code   VARCHAR(15)     NOT NULL DEFAULT '',
    his_hash       CHAR(32)        NOT NULL DEFAULT '',
    status         VARCHAR(10)     NOT NULL DEFAULT 'pending',
    result_id      BIGINT UNSIGNED NULL,
    match_method   VARCHAR(10)     NOT NULL DEFAULT '',
    matched_at     DATETIME        NULL,
    first_seen_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_sync_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_case_vn (vn),
    KEY idx_case_service (service_dt),
    KEY idx_case_status (status, service_dt),
    KEY idx_case_hn (hn, service_dt),
    KEY idx_case_pid (pid_hash, service_dt),
    KEY idx_case_scheme (scheme_main, service_dt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ค่าใช้จ่ายรวมรายหมวด (income ของ HOSxP) ต่อเคส — ไว้ใช้วิเคราะห์ว่าเข้ากองทุนไหนได้ และจับการแก้ค่าใช้จ่ายย้อนหลัง (his_hash)
CREATE TABLE IF NOT EXISTS insure_claim_case_charge (
    id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    case_id   BIGINT UNSIGNED NOT NULL,
    income    VARCHAR(4)      NOT NULL,
    amount    DECIMAL(12,2)   NOT NULL DEFAULT 0,
    items     INT UNSIGNED    NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    UNIQUE KEY uq_charge_case_income (case_id, income)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ชื่อหมวดค่าใช้จ่าย (income) ของ HOSxP — อัปเดตทุกครั้งที่ดึง
CREATE TABLE IF NOT EXISTS insure_mas_income (
    income  VARCHAR(4)   NOT NULL,
    name    VARCHAR(200) NOT NULL DEFAULT '',
    PRIMARY KEY (income)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ประวัติการดึงจาก HOSxP
CREATE TABLE IF NOT EXISTS insure_sync_log (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    kind          VARCHAR(10)     NOT NULL DEFAULT 'opd',
    date_from     DATE            NOT NULL,
    date_to       DATE            NOT NULL,
    actor         VARCHAR(50)     NOT NULL DEFAULT '',
    started_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at   DATETIME        NULL,
    visits_seen   INT UNSIGNED    NOT NULL DEFAULT 0,
    cases_new     INT UNSIGNED    NOT NULL DEFAULT 0,
    cases_changed INT UNSIGNED    NOT NULL DEFAULT 0,
    cases_missing INT UNSIGNED    NOT NULL DEFAULT 0,
    matched       INT UNSIGNED    NOT NULL DEFAULT 0,
    status        VARCHAR(10)     NOT NULL DEFAULT 'running',
    message       VARCHAR(255)    NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_sync_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ผล REP ชี้ไปที่เคสที่จับคู่ได้ (NULL = ยังจับคู่ไม่ได้)
ALTER TABLE insure_claim_result ADD COLUMN case_id BIGINT UNSIGNED NULL AFTER rep_file_id, ADD KEY idx_result_case (case_id);
