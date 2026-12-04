-- ผู้ดูแลตั้งเองได้ว่าสิทธิ (pttype) ไหน "เลิกใช้" — ไม่ต้องเชื่อ isuse ของ HOSxP อย่างเดียว
--   NULL = ตาม HOSxP (isuse = N ถือว่าเลิกใช้)   1 = ผู้ดูแลระบุว่าเลิกใช้   0 = ผู้ดูแลระบุว่ายังใช้อยู่ (แม้ HOSxP ตั้งเลิกใช้)
-- การดึงสิทธิจาก HOSxP ซ้ำไม่แตะคอลัมน์นี้
ALTER TABLE insure_cfg_pttype_map ADD COLUMN inactive_override TINYINT(1) NULL AFTER track;
