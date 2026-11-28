// [TAG: VITE_CONFIG] ตั้งค่าตัวรันและ Build โปรเจกต์ React + Vite
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages เสิร์ฟเว็บที่ https://<user>.github.io/arms-atthayasai/
// ตอน build จึงต้องตั้ง base ให้ตรงชื่อ repo ไม่งั้นไฟล์ JS/CSS โหลดไม่ขึ้น (หน้าขาว)
export default defineConfig(({ command }) => ({
  base: command === 'build' ? '/arms-atthayasai/' : '/',
  plugins: [react()],
}));
