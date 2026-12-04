// pm2: pm2 start ecosystem.config.js  →  pm2 save  →  pm2 startup (ให้เริ่มเองเมื่อรีบูตเครื่อง)
// ไม่ใส่รหัสผ่านใดๆ ที่นี่ — PHP อ่านค่าเชื่อมต่อฐานข้อมูลจาก back-end/.env เอง
module.exports = {
  apps: [
    {
      name: 'vc-insure-nightly-sync',
      script: 'nightly-sync.js',
      cwd: __dirname,
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      time: true, // ใส่เวลาหน้าบรรทัดในล็อกของ pm2
      env: {
        TZ: 'Asia/Bangkok',
        SYNC_AT: '02:00', // เวลาเริ่มทุกคืน (HH:MM)
        SYNC_DAYS: '45', // ย้อนหลังกี่วัน (รวมวันนี้)
        SYNC_CHUNK_DAYS: '7', // แบ่งดึงทีละกี่วัน
        PHP_BIN: 'php', // ถ้า php ไม่อยู่ใน PATH ใส่พาธเต็ม เช่น /usr/bin/php หรือ C:\\php\\php.exe
        // BACKEND_DIR: '/path/to/vc-insure/back-end', // ถ้าไม่ใช่ ../back-end เทียบกับโฟลเดอร์นี้
      },
    },
  ],
}
