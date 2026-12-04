import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import path from 'path'
import { prerenderBlog } from './vite-plugin-prerender-blog.js'
import { staticRoutes } from './vite-plugin-static-routes.js'
import { securityHeaders } from './vite-plugin-security-headers.js'

export default defineConfig({
  plugins: [react(), prerenderBlog(), staticRoutes(), securityHeaders()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
  base: process.env.VITE_BASE || '/',
  server: {
    watch: {
      ignored: ['**/content-factory/**'],
    },
  },
})
