import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

const cspPlugin: Plugin = {
  name: 'squish-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const csp =
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'";
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`);
  },
};

export default defineConfig({
  root: 'src/renderer',
  base: './',
  plugins: [react(), cspPlugin],
  build: {
    outDir: `${root}/dist/renderer`.replace(/\\/g, '/'),
    emptyOutDir: true,
    target: 'chrome140',
    sourcemap: false,
  },
  server: {
    host: '127.0.0.1',
  },
});
