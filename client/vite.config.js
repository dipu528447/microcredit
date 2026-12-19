import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,   // fail instead of silently moving to 5174
    proxy: { '/api': 'http://localhost:5000' },
  },
});