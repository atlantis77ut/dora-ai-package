import { bindings, defineConfig } from 'cf/config';

export default defineConfig({
  accountId: '15676d052058d870ab5228ef26ed877d',
  worker: {
    name: 'dora-ai-package',
    entrypoint: './worker.mjs',
    compatibilityDate: '2026-12-13',
    compatibilityFlags: ['nodejs_compat'],
    observability: {
      enabled: true,
      traces: { enabled: true },
    },
    assets: {
      runWorkerFirst: true,
    },
    env: {
      DB: bindings.d1({
        id: 'bb72115d-6808-4b02-abe6-84fcb871f66b',
        name: 'dora-ai-db',
      }),
      ASSETS: bindings.assets(),
      DORA_PUBLIC_URL: bindings.text('https://kontratbank.com'),
      TURNSTILE_SITE_KEY: bindings.text('0x4AAAAAAGuEWLNM-n_8adjh'),
      TURNSTILE_HOSTNAMES: bindings.text('kontratbank.com,www.kontratbank.com'),
    },
    domains: ['kontratbank.com', 'www.kontratbank.com'],
  },
});
