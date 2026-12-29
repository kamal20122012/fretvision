import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { port: 5180, strictPort: true, proxy: {
      // Keep the browser's host, so links and OAuth metadata name :5180, the address people actually use.
      '/api': { target: 'http://localhost:8787', changeOrigin: false },
      '/.well-known': { target: 'http://localhost:8787', changeOrigin: false },
    },
  },
  // The Clerk publishable key comes from the Vercel Marketplace under its Next.js name; it is public by design.
  envPrefix: ['VITE_', 'NEXT_PUBLIC_CLERK_'],
});
