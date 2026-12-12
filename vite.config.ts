import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [
    react(),
    {
      name: 'desktop-csp',
      transformIndexHtml(html) {
        const scripts = command === 'serve' ? "'self' 'unsafe-inline'" : "'self'";
        const connections = command === 'serve' ? "'self' ws://127.0.0.1:5173" : "'self'";
        return html.replace('__CSP__', `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src lrc-audio:; connect-src ${connections}; object-src 'none'; base-uri 'none'; form-action 'none'`);
      }
    }
  ],
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true }
}));
