/* eslint-env node */
/** @type {import("tailwindcss").Config} */
module.exports = {
  darkMode: ["class"],
  // Match app theme: [data-theme="dark"] and .dark
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  corePlugins: { preflight: false },
  theme: {
    extend: {},
  },
  plugins: [],
};
