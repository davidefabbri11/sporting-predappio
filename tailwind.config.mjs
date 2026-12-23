/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{astro,html,js,jsx,md,mdx,svelte,ts,tsx,vue}'],
  theme: {
    extend: {
      // Dark blue base, club azure as the only accent; "loss" and "gold" only carry meaning
      colors: {
        night: { DEFAULT: '#0A1530', deep: '#060D20', raised: '#11224A' },
        ink: '#F2F7FC',
        muted: '#A9BBD6',
        azure: { DEFAULT: '#5BA7DE', light: '#93CBF1' },
        loss: '#DE6B74',
        gold: '#D9B650',
        line: '#2B4070',
      },
      fontFamily: {
        sans: ['Archivo', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
