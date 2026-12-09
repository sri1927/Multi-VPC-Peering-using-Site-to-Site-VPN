import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { execSync } from 'child_process';
import {
  getAwsStatus,
  getAllAwsResources,
  executeAllowedAwsCommand,
  runRealNetworkTest,
  setRuntimeCredentials,
  clearRuntimeCredentials,
} from './server/awsService.ts';
import {
  getLiveServer,
  deployLiveServer,
  recordLiveHit,
  getLiveLogs,
  getAllLiveServers,
} from './server/liveServerManager.ts';

async function startServer() {
  const app = express();

  app.use(express.json());

  // Cloud Run and container health check endpoints - respond 200 OK immediately
  app.all(['/api/health', '/healthz', '/health', '/_ah/health', '/ping'], (_req, res) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // ========================================================
  // LIVE HTTP SERVER ENGINE FOR PRIVATE INSTANCES
  // Serves actual HTTP websites, persists deployments, streams NGINX logs
  // ========================================================

  // Query all live hosted servers
  app.get('/api/live-servers', (_req, res) => {
    try {
      const servers = getAllLiveServers();
      res.json({ success: true, servers });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Deploy new HTML code to a live private server (e.g. 10.20.12.108 or 10.10.4.202)
  app.post('/api/live-server/:ip/deploy', (req, res) => {
    try {
      const { ip } = req.params;
      const { html, author } = req.body;
      const server = deployLiveServer(ip, html, author || 'Engineering Team');
      res.json({ success: true, server });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Query live server telemetry & status
  app.get('/api/live-server/:ip/status', (req, res) => {
    try {
      const { ip } = req.params;
      const server = getLiveServer(ip);
      res.json({ success: true, server });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Query live NGINX access logs
  app.get('/api/live-server/:ip/logs', (req, res) => {
    try {
      const { ip } = req.params;
      const logs = getLiveLogs(ip);
      res.json({ success: true, logs });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Live HTTP Server Response (Raw HTML with real NGINX headers)
  // Handles: /:ip, /api/live-server/:ip, /live-server/:ip, /host/:ip, /server/:ip
  const handleLiveServerRequest = (req: express.Request, res: express.Response) => {
    const rawIp = req.params.ip || req.params[0] || '10.20.12.108';
    const server = getLiveServer(rawIp);
    const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress || '10.30.13.90';
    const userAgent = (req.headers['user-agent'] as string) || 'Mozilla/5.0 Edg/120.0';

    // Record live hit
    recordLiveHit(server.ip, String(clientIp).split(',')[0].trim(), req.method, req.path, 200, server.html.length, userAgent, 0.7);

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Server', server.service);
    res.setHeader('X-AWS-Instance', server.name);
    res.setHeader('X-AWS-Private-IP', server.ip);
    res.setHeader('X-Transit-Gateway-Hop', 'tgw-09a8b7c6d5e4f3210 (ASN 64512)');
    res.setHeader('X-Live-Server-Status', 'RUNNING');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.status(200).send(server.html);
  };

  // Direct IP URL endpoints on the Development URL
  // e.g. https://dev-url/10.20.12.108 or https://dev-url/10.10.4.202
  app.get('/:ip(\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3})', handleLiveServerRequest);
  app.get('/:ip(\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3})/*', handleLiveServerRequest);
  app.get('/host/:ip', handleLiveServerRequest);
  app.get('/host/:ip/*', handleLiveServerRequest);
  app.get('/server/:ip', handleLiveServerRequest);
  app.get('/server/:ip/*', handleLiveServerRequest);
  app.get('/live/:ip', handleLiveServerRequest);
  app.get('/live/:ip/*', handleLiveServerRequest);
  app.get('/api/live-server/:ip', handleLiveServerRequest);
  app.get('/api/live-server/:ip/*', handleLiveServerRequest);
  app.get('/live-server/:ip', handleLiveServerRequest);
  app.get('/live-server/:ip/*', handleLiveServerRequest);

  // AWS Real Mode Integration API Endpoints
  app.get('/api/aws/status', async (_req, res) => {
    try {
      const status = await getAwsStatus();
      res.json(status);
    } catch (err: any) {
      res.status(500).json({ configured: false, error: err.message });
    }
  });

  app.get('/api/aws/resources', async (_req, res) => {
    try {
      const resources = await getAllAwsResources();
      res.json(resources);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/aws/config', async (req, res) => {
    try {
      const { region, accessKeyId, secretAccessKey, sessionToken } = req.body;
      if (!region) {
        return res.status(400).json({ success: false, error: 'Region is required' });
      }
      setRuntimeCredentials({
        region: region.trim(),
        accessKeyId: accessKeyId ? accessKeyId.trim() : undefined,
        secretAccessKey: secretAccessKey ? secretAccessKey.trim() : undefined,
        sessionToken: sessionToken ? sessionToken.trim() : undefined,
      });

      const verification = await getAwsStatus();
      if (!verification.configured) {
        clearRuntimeCredentials();
        return res.status(401).json({
          success: false,
          error: verification.error || 'Failed to authenticate with AWS credentials',
        });
      }

      res.json({ success: true, status: verification });
    } catch (err: any) {
      clearRuntimeCredentials();
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/aws/config/clear', (_req, res) => {
    clearRuntimeCredentials();
    res.json({ success: true, message: 'AWS session credentials cleared' });
  });

  app.post('/api/aws/terminal/exec', async (req, res) => {
    try {
      const { command } = req.body;
      if (!command || typeof command !== 'string') {
        return res.status(400).json({ success: false, output: 'Missing command string' });
      }
      const result = await executeAllowedAwsCommand(command);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, output: err.message, error: err.message });
    }
  });

  app.post('/api/aws/network/test', async (req, res) => {
    try {
      const { sourceInstanceId, destinationInstanceId, sourceIp, destinationIp, protocol } = req.body;
      const result = await runRealNetworkTest({
        sourceInstanceId,
        destinationInstanceId,
        sourceIp,
        destinationIp,
        protocol,
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({
        result: 'FAILED',
        diagnosticDetails: `Network testing failed: ${err.message}`,
        routePath: 'Error',
      });
    }
  });

  app.post('/api/aws/tunnel/action', async (req, res) => {
    try {
      const { tunnelIndex, action } = req.body;
      const allRes = await getAllAwsResources();
      const vpn = allRes.vpn;

      if (!vpn || !vpn.id) {
        return res.json({
          success: false,
          status: 'NOT_CONFIGURED',
          message:
            'No Site-to-Site VPN connection is configured in the current AWS account. Real AWS tunnels cannot be toggled without an active VPN resource.',
        });
      }

      const tunnel = vpn.tunnels?.[tunnelIndex];
      if (!tunnel) {
        return res.json({
          success: false,
          status: 'NOT_CONFIGURED',
          message: `Tunnel index ${tunnelIndex} not found in AWS VPN ${vpn.id}.`,
        });
      }

      // In real AWS, tunnel UP/DOWN state is governed by the customer gateway router BGP/IPsec state.
      // We report actual status without pretending or creating/deleting resources.
      res.json({
        success: true,
        status: tunnel.status === 'UP' ? 'CONNECTED' : 'DISCONNECTED',
        actualStatus: tunnel.status,
        tunnelId: tunnel.tunnelId,
        outsideIp: tunnel.outsideIpAddress,
        message:
          tunnel.status === 'UP'
            ? `Tunnel ${tunnel.tunnelId} is verified Connected in AWS (Outside IP: ${tunnel.outsideIpAddress}). IPsec Phase 1/Phase 2 SAs active.`
            : `Tunnel ${tunnel.tunnelId} is currently Disconnected in AWS (Outside IP: ${tunnel.outsideIpAddress}). To bring this tunnel UP, initiate IKE negotiation from your on-premises customer gateway router.`,
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  const distPath = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.resolve(distPath, 'index.html');

  // Determine port: command line argument --port takes priority
  let portFromArgs: number | undefined;
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const parsed = parseInt(process.argv[portArgIndex + 1], 10);
    if (!isNaN(parsed)) {
      portFromArgs = parsed;
    }
  }

  // Determine runtime mode:
  // Explicit dev mode is active ONLY when npm_lifecycle_event is 'dev' or --dev flag is passed.
  // In all other environments (Cloud Run, npm start, node server.ts), run in production mode.
  const isDevLifecycle = process.env.npm_lifecycle_event === 'dev' || process.argv.includes('--dev');
  const isProduction = !isDevLifecycle;

  let port: number;
  if (portFromArgs) {
    port = portFromArgs;
  } else if (process.env.NGINX_PORT && process.env.DEFAULT_APP_PORT) {
    // When inside an AI Studio container where Nginx is proxying 8080 -> 3000
    port = parseInt(process.env.DEFAULT_APP_PORT, 10);
  } else if (process.env.PORT) {
    // Standard Cloud Run live deployment
    port = parseInt(process.env.PORT, 10);
  } else {
    port = isProduction ? 8080 : 3000;
  }

  if (!isProduction) {
    // Development mode (AI Studio preview iframe): mount Vite middleware on port 3000
    console.log(`Starting development server with Vite middleware on port ${port}...`);
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);

    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`Development server running on http://0.0.0.0:${port}`);
    });

    const shutdown = () => {
      server.close(() => process.exit(0));
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } else {
    // Production mode (Cloud Run live deployment)
    console.log(`Starting production server on port ${port}...`);

    // Ensure production build exists before serving
    if (!fs.existsSync(distIndexPath)) {
      console.log('Production build not found at dist/index.html. Running vite build synchronously...');
      try {
        execSync('npm run build', { stdio: 'inherit' });
      } catch (buildErr) {
        console.error('Failed to run production build synchronously:', buildErr);
      }
    }

    if (fs.existsSync(distPath)) {
      app.use(
        express.static(distPath, {
          maxAge: '1y',
          index: false,
          setHeaders: (res, filePath) => {
            // HTML files should never be aggressively cached
            if (filePath.endsWith('.html')) {
              res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            }
          },
        })
      );
    }

    // SPA fallback: return index.html for all non-static GET routes
    app.get('*', (_req, res) => {
      if (fs.existsSync(distIndexPath)) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.sendFile(distIndexPath);
      } else {
        res.status(200).send(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Secure Multi-VPC & VPN Monitor</title>
  </head>
  <body style="margin: 0; background: #020617; color: #f8fafc; font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh;">
    <div style="text-align: center;">
      <h2 style="font-size: 1.25rem; font-weight: 600; margin-bottom: 0.5rem;">Secure Multi-VPC & VPN Monitor</h2>
      <p style="color: #94a3b8; font-size: 0.875rem;">Initializing AWS Transit Gateway Operations Console...</p>
    </div>
  </body>
</html>`);
      }
    });

    const server = app.listen(port, '0.0.0.0', () => {
      console.log(`Production server running and listening on http://0.0.0.0:${port}`);
    });

    const shutdown = () => {
      console.log('Received shutdown signal, closing server gracefully...');
      server.close(() => process.exit(0));
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  }
}

startServer().catch((err) => {
  console.error('Fatal error during server startup:', err);
  process.exit(1);
});
