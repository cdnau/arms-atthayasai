// [TAG: TAILWIND_THEME] ตั้งค่าสีธีมหลัก (ดำ-ส้ม) และฟอนต์ภาษาไทย
/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontSize: { xs: ["0.875rem", "1.4rem"], sm: ["0.9375rem", "1.5rem"] },
      borderRadius: { xl: "10px", "2xl": "14px" },
      fontFamily: {
        sans: ['"Noto Sans Thai"', 'Inter', 'system-ui', 'sans-serif'],
      },
      colors: {
        brand: { 500: '#F97316', 600: '#C2410C', 700: '#9A3412' },
        obsidian: { 950: '#0B0B0D', 900: '#131317', 800: '#1B1B21', 700: '#272730' },
      },
    },
  },
  plugins: [],
};
