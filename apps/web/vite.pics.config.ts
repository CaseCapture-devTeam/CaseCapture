import { defineConfig, mergeConfig } from 'vite';
import base from './vite.config';

// throwaway: the same app on my own ports (web 5361, api 8796), never committed
export default mergeConfig(
  (base as { default?: unknown }).default ?? base,
  defineConfig({ server: { port: 5361, strictPort: true, proxy: { '/v1': { target: 'http://localhost:8796', changeOrigin: true, ws: true }, '/health': { target: 'http://localhost:8796', changeOrigin: true } } } }),
);
