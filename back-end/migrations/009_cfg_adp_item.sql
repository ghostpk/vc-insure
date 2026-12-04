-- ตั้งค่า "รายการพิเศษ (ADP)" ของ รพ.: รหัสรายการ (icode) ใน HOSxP ที่ผูกกับกองทุนเฉพาะ — แอดมินแก้ได้ที่หน้าเว็บ (ตั้งค่า › รายการพิเศษ)
-- ใช้ตอนดึงเคสจาก HOSxP เพื่อติดธง (insure_claim_case.adp_flags) แล้ววิเคราะห์ "กองทุนที่ส่งเบิกได้" (models/fund_rules.php)
-- flag: DRUG_DELIVERY = ส่งยาถึงบ้าน (HC14) · TELEMED = บริการสาธารณสุขทางไกล (HC15) · SPECC = LAB นอกหน่วยบริการ
-- 1 icode ผูกได้ 1 flag · 1 flag มีได้หลาย icode
CREATE TABLE IF NOT EXISTS insure_cfg_adp_item (
    id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    flag        VARCHAR(20)   NOT NULL,
    icode       VARCHAR(15)   NOT NULL,
    note        VARCHAR(200)  NOT NULL DEFAULT '',
    active      TINYINT(1)    NOT NULL DEFAULT 1,
    updated_by  VARCHAR(50)   NOT NULL DEFAULT '',
    updated_at  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_adp_icode (icode),
    KEY idx_adp_flag (flag)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ค่าตั้งต้นตามภาพตารางภายใน รพ. (doc/PP-AND-ADP.md §2) — ตรวจแล้วว่ามีรหัสทั้งสามในทะเบียนรายการของ HOSxP
INSERT INTO insure_cfg_adp_item (flag, icode, note, updated_by) VALUES
    ('DRUG_DELIVERY', '3034119', 'รับยาที่บ้าน (HMD) · ADP DRUG type 3 · 50 บาท', 'system'),
    ('TELEMED', '3032990', 'ค่าบริการ Telemed · ADP TELEMED type 3 · 50 บาท', 'system'),
    ('SPECC', '3034580', 'ค่าเก็บสิ่งส่งตรวจ LAB นอกหน่วยบริการ · ADP SPECC type 3 · 80 บาท', 'system')
ON DUPLICATE KEY UPDATE icode = icode;
