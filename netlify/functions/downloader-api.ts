import { createApp } from '../../src/downloader-api/app.js';

const app = createApp();

export default async function handler(req: Request): Promise<Response> {
  return app.fetch(req);
}

export const config = {
  path: [
    '/api/health',
    '/api/play',
    '/api/audio/*',
    '/api/lyrics',
    '/api/spotify/*',
    '/api/tiktok/*',
    '/api/instagram/*',
  ],
};
