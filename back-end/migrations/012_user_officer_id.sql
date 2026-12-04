-- เก็บรหัส officer_id จากตาราง officer ของ HOSxP ไว้ผูกกับผู้ใช้ในระบบ
ALTER TABLE insure_app_user
    ADD COLUMN officer_id INT NULL AFTER username,
    ADD KEY idx_user_officer_id (officer_id);
