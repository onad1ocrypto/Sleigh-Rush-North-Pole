import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createGameServer } from './src/server/createGameServer';

function getCliArg(names: string[]): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    for (const name of names) {
      if (arg === name && i + 1 < args.length) {
        return args[i + 1];
      }
      if (arg.startsWith(`${name}=`)) {
        return arg.slice(name.length + 1);
      }
    }
  }
  return undefined;
}

async function startServer() {
  const { app, attachWebSocket } = createGameServer();
  const isProd = process.env.NODE_ENV === 'production';
  let viteServer: { close: () => Promise<void> } | null = null;

  if (isProd) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
      },
      appType: 'spa',
    });
    viteServer = vite;
    app.use(vite.middlewares);
  }

  const server = http.createServer(app);
  const wss = attachWebSocket(server);

  const cliPort = Number(getCliArg(['--port', '-p']));
  const envPort = Number(process.env.PORT);
  const PORT =
    Number.isFinite(cliPort) && cliPort > 0
      ? cliPort
      : Number.isFinite(envPort) && envPort > 0
        ? envPort
        : 3000;
  const HOST = getCliArg(['--host']) || process.env.HOST || '0.0.0.0';

  server.listen(PORT, HOST, () => {
    console.log(`[sleigh-rush] Server running on http://${HOST}:${PORT}`);
  });

  const shutdown = () => {
    wss.close();
    server.close(() => {
      void viteServer?.close().finally(() => process.exit(0));
      if (!viteServer) process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('[sleigh-rush] Failed to start server:', err);
  process.exit(1);
});
