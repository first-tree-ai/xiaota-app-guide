// 本地开发服务器：Hono app + 提供 public/ 静态文件（线上由 Vercel CDN 提供，serveStatic 在 Vercel 上无效）。
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import app from '../src/index.js';

const port = Number(process.env.PORT || 3000);
const root = new Hono();
root.use('*', serveStatic({ root: './public' })); // 先找静态文件
root.route('/', app); // 找不到再交给应用
serve({ fetch: root.fetch, port }, () => console.log(`http://localhost:${port}`));
