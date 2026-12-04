-- ผลตอบกลับ REP จาก สปสช. (ไฟล์ .xls ของ e-Claim): ไฟล์ที่อัปโหลด + ผลรายเคส (TRAN_ID) + รายการย่อย (DENY / จ่าย 0 / ยา)
-- กฎตั้งชื่อ: ตารางขึ้นต้น insure_ · ไม่เก็บชื่อ-สกุลผู้ป่วย เก็บเลขบัตรแบบเข้ารหัส (pid_enc) + แฮช (pid_hash) · ไม่ใช้ชนิด JSON (เก็บเป็น LONGTEXT)

-- 1 แถวต่อ 1 ไฟล์ที่อัปโหลด: preview = อ่านแล้วรอยืนยัน · committed = บันทึกผลแล้ว (นับในผลรายกองทุน)
CREATE TABLE IF NOT EXISTS insure_rep_file (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    filename       VARCHAR(255)    NOT NULL,
    sha256         CHAR(64)        NOT NULL,
    hcode          VARCHAR(10)     NOT NULL DEFAULT '',
    case_type      VARCHAR(4)      NOT NULL DEFAULT '',
    send_date      DATE            NULL,
    rep_no         VARCHAR(100)    NOT NULL DEFAULT '',
    status         VARCHAR(10)     NOT NULL DEFAULT 'preview',
    case_count     INT UNSIGNED    NOT NULL DEFAULT 0,
    pass_count     INT UNSIGNED    NOT NULL DEFAULT 0,
    fail_count     INT UNSIGNED    NOT NULL DEFAULT 0,
    total_claim    DECIMAL(14,2)   NOT NULL DEFAULT 0,
    total_paid     DECIMAL(14,2)   NOT NULL DEFAULT 0,
    reconciled     TINYINT(1)      NOT NULL DEFAULT 0,
    summary        LONGTEXT        NULL,
    stored_path    VARCHAR(255)    NOT NULL DEFAULT '',
    uploaded_by    VARCHAR(50)     NOT NULL DEFAULT '',
    uploaded_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    committed_at   DATETIME        NULL,
    PRIMARY KEY (id),
    KEY idx_rep_file_sha (sha256),
    KEY idx_rep_file_status (status, uploaded_at),
    KEY idx_rep_file_send (send_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 1 แถวต่อ 1 TRAN_ID ต่อ REP · unique (rep_no, tran_id) กันบันทึกซ้ำ
-- error_class: none = ผ่าน ('-') · c = ติดรหัส C (ตัวเลข) · deny = DENY · other = อื่นๆ เช่น D001 (ไม่ผ่านตรวจก่อนจ่าย ต้องตัดสินใจภายใน 10 วัน)
-- status: passed · partial (ผ่านแต่มีรายการที่จ่าย 0) · denied (Error Code = DENY: มีรายการถูกปฏิเสธ ต้องแก้) · error (ติดรหัส C/อื่นๆ ต้องแก้)
-- (denied + error = "ไม่ผ่าน" ตรงกับช่อง "ไม่ผ่าน" ของชีต Summary)
CREATE TABLE IF NOT EXISTS insure_claim_result (
    id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    rep_file_id     BIGINT UNSIGNED NOT NULL,
    rep_no          VARCHAR(20)     NOT NULL,
    tran_id         VARCHAR(20)     NOT NULL,
    seq_no          VARCHAR(30)     NOT NULL DEFAULT '',
    hn              VARCHAR(20)     NOT NULL DEFAULT '',
    an              VARCHAR(20)     NOT NULL DEFAULT '',
    pid_enc         VARCHAR(255)    NOT NULL DEFAULT '',
    pid_hash        CHAR(64)        NOT NULL DEFAULT '',
    case_type       VARCHAR(4)      NOT NULL DEFAULT '',
    service_dt      DATETIME        NULL,
    discharge_dt    DATETIME        NULL,
    error_code      VARCHAR(20)     NOT NULL DEFAULT '',
    error_class     VARCHAR(5)      NOT NULL DEFAULT 'none',
    status          VARCHAR(8)      NOT NULL DEFAULT 'passed',
    fund_main       VARCHAR(100)    NOT NULL DEFAULT '',
    fund_sub        VARCHAR(100)    NOT NULL DEFAULT '',
    scheme_main     VARCHAR(10)     NOT NULL DEFAULT '',
    scheme_sub      VARCHAR(30)     NOT NULL DEFAULT '',
    claim_amount    DECIMAL(12,2)   NOT NULL DEFAULT 0,
    paid_amount     DECIMAL(12,2)   NOT NULL DEFAULT 0,
    late_pct        DECIMAL(6,2)    NOT NULL DEFAULT 0,
    drg             VARCHAR(10)     NOT NULL DEFAULT '',
    rw              DECIMAL(10,4)   NOT NULL DEFAULT 0,
    adjrw           DECIMAL(10,4)   NOT NULL DEFAULT 0,
    fund_breakdown  LONGTEXT        NULL,
    remark          TEXT            NULL,
    audit_result    TEXT            NULL,
    invoice_no      VARCHAR(50)     NOT NULL DEFAULT '',
    osr_deadline    DATE            NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_result_rep_tran (rep_no, tran_id),
    KEY idx_result_file (rep_file_id),
    KEY idx_result_tran (tran_id),
    KEY idx_result_status (status, service_dt),
    KEY idx_result_error (error_code),
    KEY idx_result_hn (hn, service_dt),
    KEY idx_result_seq (seq_no)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- รายการย่อยของแต่ละเคส: DENY (รหัส DENY ต่อรายการ) · ZERO (จ่าย 0 พร้อมเหตุผล) · DRUG (ยาที่ติดรหัส/ได้น้อยกว่าที่ขอ)
CREATE TABLE IF NOT EXISTS insure_claim_result_item (
    id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    result_id     BIGINT UNSIGNED NOT NULL,
    kind          VARCHAR(5)      NOT NULL,
    fund          VARCHAR(100)    NOT NULL DEFAULT '',
    claim_code    VARCHAR(30)     NOT NULL DEFAULT '',
    tmt           VARCHAR(20)     NOT NULL DEFAULT '',
    category      VARCHAR(20)     NOT NULL DEFAULT '',
    qty_claim     DECIMAL(12,2)   NOT NULL DEFAULT 0,
    qty_paid      DECIMAL(12,2)   NOT NULL DEFAULT 0,
    amount_claim  DECIMAL(12,2)   NOT NULL DEFAULT 0,
    amount_paid   DECIMAL(12,2)   NOT NULL DEFAULT 0,
    deny_code     VARCHAR(20)     NOT NULL DEFAULT '',
    reason        TEXT            NULL,
    PRIMARY KEY (id),
    KEY idx_item_result (result_id),
    KEY idx_item_deny (deny_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
