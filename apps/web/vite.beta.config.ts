import { mergeConfig } from 'vite';
import base from './vite.config';

/** Only for the beta-readiness journeys (e2e/beta): `vite preview` forwards /v1 to the local test server on BETA_API_PORT (default 8822). */
const api = `http://127.0.0.1:${process.env.BETA_API_PORT ?? '8822'}`;
export default mergeConfig(base as never, {
  server: { proxy: { '/v1': { target: api, changeOrigin: true, ws: false }, '/health': { target: api, changeOrigin: true } } },
});
