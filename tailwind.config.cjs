/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0F172A',
        surface: '#F9FAFB',
        line: '#E5E7EB',
        emeraldBrand: '#16A34A',
      },
      fontFamily: {
        sans: [
          '"PingFang SC"',
          '"Microsoft YaHei"',
          '"Segoe UI"',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
        mono: [
          'ui-monospace',
          '"Cascadia Mono"',
          'Consolas',
          '"SFMono-Regular"',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};
