import 'dotenv/config';
import express, { type Express } from 'express';
import http from 'node:http';
import path from 'node:path';
import { createCryptoService } from './src/server/crypto.ts';
import { createRepository } from './src/server/db/factory.ts';
import type { IPmsRepository } from './src/server/db/interface.ts';
import { bootstrapMasterAdmin } from './src/server/bootstrap.ts';
import { createApp } from './src/server/app.ts';
import {
  startAuditRetentionScheduler,
  type AuditRetentionSchedulerHandle,
} from './src/server/audit-retention.ts';
import { resolveUploadsDirectory } from './src/server/uploads.ts';

const NO_HMR_VITE_CLIENT_SCRIPT = `import "/@vite/env";

const sheetsMap = new Map();
const linkSheetsMap = new Map();

if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    const id = el.getAttribute("data-vite-dev-id");
    if (id) sheetsMap.set(id, el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    const id = el.getAttribute("data-vite-dev-id");
    if (id) linkSheetsMap.set(id, el);
  });
}

let lastInsertedStyle;

function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => {
        lastInsertedStyle = undefined;
      }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}

function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document
      .querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]')
      .forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}

const hotDataMap = new Map();

function createHotContext(moduleUrl) {
  if (!hotDataMap.has(moduleUrl)) {
    hotDataMap.set(moduleUrl, {});
  }
  return {
    get data() {
      return hotDataMap.get(moduleUrl);
    },
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}

const { HTMLElement = class {} } = globalThis;
class ErrorOverlay extends HTMLElement {
  constructor() {
    super();
  }
  close() {
    this.parentNode?.removeChild(this);
  }
}

export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`;

function parseCliOption(argv: string[], flag: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === flag && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith(`${flag}=`)) {
      return arg.slice(flag.length + 1);
    }
  }
  return undefined;
}

function resolveListenPort(argv: string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env): number {
  const cliPortRaw = parseCliOption(argv, '--port');
  if (cliPortRaw) {
    const parsed = Number(cliPortRaw);
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      return parsed;
    }
  }

  const envPortRaw = (env.PORT ?? '').trim();
  const nginxPortRaw = (env.NGINX_PORT ?? '').trim();
  const defaultAppPortRaw = (env.DEFAULT_APP_PORT ?? '').trim();

  // In dev preview behind Nginx, container PORT (e.g. 8080) belongs to Nginx;
  // bind the internal app port (DEFAULT_APP_PORT / 3000) to avoid EADDRINUSE.
  if (env.NODE_ENV !== 'production' && envPortRaw && nginxPortRaw && envPortRaw === nginxPortRaw) {
    const fallbackPort = Number(defaultAppPortRaw || 3000);
    if (Number.isInteger(fallbackPort) && fallbackPort > 0 && fallbackPort <= 65535) {
      return fallbackPort;
    }
  }

  const parsedEnvPort = Number(envPortRaw || defaultAppPortRaw || 3000);
  return Number.isInteger(parsedEnvPort) && parsedEnvPort > 0 && parsedEnvPort <= 65535
    ? parsedEnvPort
    : 3000;
}

function resolveListenHost(argv: string[] = process.argv.slice(2)): string {
  const cliHost = parseCliOption(argv, '--host')?.trim();
  return cliHost || '0.0.0.0';
}

async function startServer() {
  const port = resolveListenPort();
  const host = resolveListenHost();
  const uploadsDir = resolveUploadsDirectory(process.cwd());
  const isProd = process.env.NODE_ENV === 'production';

  let readyApp: Express | null = null;
  let repo: IPmsRepository | null = null;
  let auditScheduler: AuditRetentionSchedulerHandle | null = null;
  let viteServer: { close: () => Promise<void> } | null = null;
  let shuttingDown = false;

  const initPromise = (async () => {
    const viteStartPromise = isProd
      ? Promise.resolve(null)
      : import('vite').then(({ createServer: createViteServer }) =>
          createViteServer({
            server: {
              middlewareMode: true,
              hmr: false,
              ws: false,
            },
            appType: 'spa',
          })
        );

    const resolvedRepo = await createRepository();
    repo = resolvedRepo;

    const cryptoSvc = createCryptoService(process.env.MASTER_ENCRYPTION_KEY);
    const bootstrapState = await bootstrapMasterAdmin(resolvedRepo, process.env);
    auditScheduler = startAuditRetentionScheduler(resolvedRepo);
    const app = createApp(resolvedRepo, cryptoSvc, bootstrapState, uploadsDir);

    if (isProd) {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('/@vite/client', (_req, res) => {
        res
          .status(200)
          .type('application/javascript')
          .setHeader('Cache-Control', 'no-store')
          .send(NO_HMR_VITE_CLIENT_SCRIPT);
      });

      const vite = await viteStartPromise;
      if (vite) {
        viteServer = vite;
        app.use(vite.middlewares);
      }
    }

    readyApp = app;
    console.log(
      `[Hotel PMS] Listening on http://${host}:${port} (db=${resolvedRepo.getDialect()}, uploads=${uploadsDir}, envMaster=${bootstrapState.envManagedMasterAdmin})`
    );
  })();

  const server = http.createServer((req, res) => {
    if (readyApp) {
      readyApp(req, res);
      return;
    }

    initPromise.then(
      () => {
        if (readyApp) {
          readyApp(req, res);
        } else if (!res.headersSent) {
          res.statusCode = 503;
          res.end('Server initializing');
        }
      },
      () => {
        if (!res.headersSent) {
          res.statusCode = 503;
          res.end('Server failed to initialize');
        }
      }
    );
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    const forceTimer = setTimeout(() => process.exit(0), 2500);
    forceTimer.unref();

    try {
      auditScheduler?.stop();
      server.closeAllConnections?.();
      server.close();
      if (viteServer) {
        await viteServer.close().catch(() => {});
      }
      if (repo) {
        await repo.close().catch(() => {});
      }
    } finally {
      clearTimeout(forceTimer);
      process.exit(0);
    }
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());

  await initPromise;
}

startServer().catch((err) => {
  console.error('[Hotel PMS] Fatal startup error:', err);
  process.exit(1);
});
