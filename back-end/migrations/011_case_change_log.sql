-- ธงเตือน "ข้อมูลเปลี่ยนหลังส่งเบิก": ตัวดึงจาก HOSxP พบว่าเคสที่มีผล REP แล้ว (ส่งไปแล้ว) ถูกแก้ใน HOSxP ภายหลัง
-- 1 แถวต่อ 1 ครั้งที่ตรวจพบ · เก็บแค่ว่าแก้กลุ่มข้อมูลไหน (fields) และยอดก่อน/หลัง — ไม่เก็บเลขบัตร/ชื่อ · ตารางขึ้นต้น insure_
-- ack_at IS NULL = ยังไม่มีคนรับทราบ (นับเป็นเคสที่ต้องตรวจ) · fields คั่นด้วยจุลภาค: income, pay, pdx, scheme, authen, hosp, cid, patient, items

CREATE TABLE IF NOT EXISTS insure_claim_case_change (
    id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    case_id        BIGINT UNSIGNED NOT NULL,
    changed_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    fields         VARCHAR(120)    NOT NULL DEFAULT '',
    status_before  VARCHAR(10)     NOT NULL DEFAULT '',
    income_old     DECIMAL(12,2)   NOT NULL DEFAULT 0,
    income_new     DECIMAL(12,2)   NOT NULL DEFAULT 0,
    pay_fund_old   DECIMAL(12,2)   NOT NULL DEFAULT 0,
    pay_fund_new   DECIMAL(12,2)   NOT NULL DEFAULT 0,
    ack_by         VARCHAR(50)     NOT NULL DEFAULT '',
    ack_at         DATETIME        NULL,
    ack_note       VARCHAR(200)    NOT NULL DEFAULT '',
    PRIMARY KEY (id),
    KEY idx_change_case (case_id, ack_at),
    KEY idx_change_open (ack_at, changed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
