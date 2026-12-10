import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const espnProxy = {
  '/api/espn': {
    target: 'https://site.api.espn.com',
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/espn/, ''),
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: espnProxy,
  },
  preview: {
    proxy: espnProxy,
  },
});
