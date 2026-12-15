import { fileURLToPath } from 'node:url';
import { transformWithOxc } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Next.js pages under app/ are `.js` files containing JSX; Vite only parses JSX in .jsx, so compile those first.
const appJsxInJs = {
  name: 'app-jsx-in-js',
  enforce: 'pre',
  async transform(code, id) {
    if (!/\/app\/.*\.js$/.test(id) || id.includes('/node_modules/')) return null;
    return transformWithOxc(code, id, { lang: 'jsx', jsx: { runtime: 'automatic' } });
  },
};

// Frontend unit/component tests. The older `node --test tests/*.test.js` suite runs separately (see package.json).
export default defineConfig({
  plugins: [appJsxInJs, react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./', import.meta.url)) } },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.{js,jsx}'],
    restoreMocks: true,
  },
});
