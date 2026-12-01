import { defineConfig } from 'vite';

const proxy = { '/api': process.env.HELPDESK_API_URL ?? 'http://127.0.0.1:5081' };
export default defineConfig({ server: { proxy }, preview: { proxy } });
