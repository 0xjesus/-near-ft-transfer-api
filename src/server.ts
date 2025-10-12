import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'path';
import { readFileSync } from 'fs';
import { getConfig, validateConfig } from './config';
import { TransferService } from './transfer-service';
import { TransferRequest } from './types';
import { logApiEvent } from './logger';
import { eventLog } from './event-log';

const app = express();
app.use(cors());
app.use(express.json());

let transferService: TransferService;
const serverStartTime = Date.now();
const SERVER_VERSION = getServerVersion();

function getServerVersion(): string {
  try {
    const packageJsonPath = path.resolve(__dirname, '..', '..', 'package.json');
    const packageJsonRaw = readFileSync(packageJsonPath, 'utf8');
    const pkg = JSON.parse(packageJsonRaw);
    return pkg.version || '0.0.0';
  } catch (error) {
    console.error('[SERVER] Failed to read package version:', error);
    return '0.0.0';
  }
}

/**
 * Health check endpoint
 */
app.get('/health', (req: Request, res: Response) => {
  console.log('[API] Health check requested');
  const payload = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: Math.floor((Date.now() - serverStartTime) / 1000),
    version: SERVER_VERSION,
  };
  res.json(payload);
  logApiEvent({
    method: 'GET',
    path: '/health',
    status: 200,
    message: 'Health check',
    metadata: payload,
  });
});

/**
 * Get FT balance for an account
 */
app.get('/balance/:accountId', async (req: Request, res: Response) => {
  try {
    const accountId = req.params.accountId;
    console.log('[API] Balance request for:', accountId);

    if (!transferService) {
      logApiEvent({
        method: 'GET',
        path: '/balance/:accountId',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    const balance = await transferService.getFTBalance(accountId);
    res.json({
      account_id: accountId,
      balance
    });

    logApiEvent({
      method: 'GET',
      path: '/balance/:accountId',
      status: 200,
      message: 'Balance fetched',
      metadata: { accountId, balance },
    });
  } catch (error: any) {
    console.error('[API] Balance request failed:', error.message);
    logApiEvent({
      method: 'GET',
      path: '/balance/:accountId',
      status: 500,
      message: 'Balance request failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Get service statistics
 */
app.get('/stats', (req: Request, res: Response) => {
  console.log('[API] Stats requested');
  if (!transferService) {
    logApiEvent({
      method: 'GET',
      path: '/stats',
      status: 503,
      message: 'Transfer service not initialized',
    });
    return res.status(503).json({
      error: 'Transfer service not initialized',
    });
  }
  const stats = transferService.getStats();
  res.json(stats);

  console.log('[API] 📊 Stats:', {
    total: stats.stats.totalTransfers,
    successful: stats.stats.successfulTransfers,
    failed: stats.stats.failedTransfers,
    successRate: stats.stats.successRate,
    throughput: stats.stats.throughput,
    queueSize: stats.stats.queueSize,
  });

  logApiEvent({
    method: 'GET',
    path: '/stats',
    status: 200,
    message: 'Service statistics fetched',
    metadata: {
      totalTransfers: stats.stats.totalTransfers,
      successfulTransfers: stats.stats.successfulTransfers,
      failedTransfers: stats.stats.failedTransfers,
      successRate: stats.stats.successRate,
      throughput: stats.stats.throughput,
      queueSize: stats.stats.queueSize,
    },
  });
});

/**
 * Transfer FT tokens
 */
app.post('/transfer', async (req: Request, res: Response) => {
  try {
    const request: TransferRequest = req.body;

    console.log('[API] Transfer request received:', {
      receiver_id: request.receiver_id,
      amount: request.amount,
      memo: request.memo,
    });

    // Validate request
    if (!request.receiver_id) {
      console.error('[API] Missing receiver_id');
      logApiEvent({
        method: 'POST',
        path: '/transfer',
        status: 400,
        message: 'Missing receiver_id',
      });
      return res.status(400).json({
        error: 'receiver_id is required',
      });
    }

    if (!request.amount) {
      console.error('[API] Missing amount');
      logApiEvent({
        method: 'POST',
        path: '/transfer',
        status: 400,
        message: 'Missing amount',
      });
      return res.status(400).json({
        error: 'amount is required',
      });
    }

    // Validate amount is a valid number string
    try {
      BigInt(request.amount);
    } catch (error) {
      console.error('[API] Invalid amount:', request.amount);
      logApiEvent({
        method: 'POST',
        path: '/transfer',
        status: 400,
        message: 'Invalid amount',
      });
      return res.status(400).json({
        error: 'amount must be a valid number string',
      });
    }

    // Queue the transfer
    const response = await transferService.queueTransfer(request);

    console.log('[API] Transfer queued successfully:', response);

    res.json(response);
    logApiEvent({
      method: 'POST',
      path: '/transfer',
      status: 200,
      message: 'Transfer queued',
      metadata: {
        transferId: response.transfer_id,
        receiver: request.receiver_id,
        amount: request.amount,
      },
    });
  } catch (error: any) {
    console.error('[API] Transfer request failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/transfer',
      status: 500,
      message: 'Transfer request failed',
      metadata: {
        error: error.message,
      },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Get transfer status
 */
app.get('/transfer/:id', (req: Request, res: Response) => {
  const transferId = req.params.id;

  console.log('[API] Transfer status requested:', transferId);

  const status = transferService.getTransferStatus(transferId);

  if (!status) {
    console.log('[API] Transfer not found:', transferId);
    logApiEvent({
      method: 'GET',
      path: '/transfer/:id',
      status: 404,
      message: 'Transfer not found',
      metadata: { transferId },
    });
    return res.status(404).json({
      error: 'Transfer not found',
    });
  }

  console.log('[API] Transfer status:', status);

  res.json(status);
  logApiEvent({
    method: 'GET',
    path: '/transfer/:id',
    status: 200,
    message: 'Transfer status fetched',
    metadata: {
      transferId,
      status: status.status,
    },
  });
});

/**
 * Batch transfer endpoint (for high-performance testing)
 */
app.post('/transfer/batch', async (req: Request, res: Response) => {
  try {
    const requests: TransferRequest[] = req.body.transfers;

    console.log('[API] Batch transfer request received:', {
      count: requests?.length || 0,
    });

    if (!Array.isArray(requests)) {
      console.error('[API] Invalid batch request: transfers must be an array');
      logApiEvent({
        method: 'POST',
        path: '/transfer/batch',
        status: 400,
        message: 'Invalid batch request payload',
      });
      return res.status(400).json({
        error: 'transfers must be an array',
      });
    }

    // Queue all transfers
    const responses = await Promise.all(
      requests.map(request => transferService.queueTransfer(request))
    );

    console.log('[API] Batch transfer queued successfully:', {
      count: responses.length,
    });

    res.json({
      count: responses.length,
      transfers: responses,
    });
    logApiEvent({
      method: 'POST',
      path: '/transfer/batch',
      status: 200,
      message: 'Batch transfer queued',
      metadata: {
        count: responses.length,
      },
    });
  } catch (error: any) {
    console.error('[API] Batch transfer request failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/transfer/batch',
      status: 500,
      message: 'Batch transfer failed',
      metadata: {
        error: error.message,
      },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Start the server
 */
async function start() {
  console.log('========================================');
  console.log('NEAR FT Transfer API Server');
  console.log('========================================');

  try {
    // Load and validate configuration
    const config = getConfig();
    validateConfig(config);

    // Initialize transfer service
    console.log('[SERVER] Initializing transfer service...');
    transferService = new TransferService(config);
    await transferService.initialize();

    // Start HTTP server
    const server = app.listen(config.port, config.apiHost, () => {
      console.log('========================================');
      console.log(`[SERVER] API server listening on http://${config.apiHost}:${config.port}`);
      console.log('========================================');
      console.log('Endpoints:');
      console.log(`  GET  /health                    - Health check`);
      console.log(`  GET  /stats                     - Service statistics`);
      console.log(`  GET  /balance/:accountId        - Get FT balance`);
      console.log(`  POST /transfer                  - Queue a single transfer`);
      console.log(`  POST /transfer/batch            - Queue multiple transfers`);
      console.log(`  GET  /transfer/:id              - Get transfer status`);
      console.log(`  POST /load-test/start           - Start a new load test run`);
      console.log(`  POST /load-test/end             - End current load test run`);
      console.log(`  GET  /load-test/runs            - Get all load test runs`);
      console.log(`  GET  /load-test/runs/:testId    - Get detailed run data`);
      console.log('========================================');
    });

    // Graceful shutdown
    process.on('SIGTERM', async () => {
      console.log('[SERVER] SIGTERM received, shutting down gracefully...');
      server.close();
      await transferService.shutdown();
      process.exit(0);
    });

    process.on('SIGINT', async () => {
      console.log('[SERVER] SIGINT received, shutting down gracefully...');
      server.close();
      await transferService.shutdown();
      process.exit(0);
    });

  } catch (error: any) {
    console.error('[SERVER] Failed to start:', error.message);
    console.error(error);
    process.exit(1);
  }
}

// Start the server
start();
/**
 * Fetch recent API activity
 */
app.get('/events', (req: Request, res: Response) => {
  const events = eventLog.all();
  res.json({ events });
  logApiEvent({
    method: 'GET',
    path: '/events',
    status: 200,
    message: 'Event log fetched',
    metadata: { count: events.length },
  });
});

/**
 * Clear Redis cache and reset transfer queue
 */
app.post('/admin/clear', async (req: Request, res: Response) => {
  try {
    console.log('[API] Clear cache and queue requested');

    if (!transferService) {
      logApiEvent({
        method: 'POST',
        path: '/admin/clear',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    await transferService.clearAll();

    logApiEvent({
      method: 'POST',
      path: '/admin/clear',
      status: 200,
      message: 'Cache and queue cleared successfully',
    });

    res.json({
      success: true,
      message: 'Redis cache and transfer queue cleared successfully',
    });
  } catch (error: any) {
    console.error('[API] Clear request failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/admin/clear',
      status: 500,
      message: 'Clear request failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Stop processing transfers (pause the service)
 */
app.post('/admin/stop', async (req: Request, res: Response) => {
  try {
    console.log('[API] Stop processing requested');

    if (!transferService) {
      logApiEvent({
        method: 'POST',
        path: '/admin/stop',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    await transferService.stopProcessing();

    logApiEvent({
      method: 'POST',
      path: '/admin/stop',
      status: 200,
      message: 'Transfer processing stopped',
    });

    res.json({
      success: true,
      message: 'Transfer processing stopped',
    });
  } catch (error: any) {
    console.error('[API] Stop request failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/admin/stop',
      status: 500,
      message: 'Stop request failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Resume processing transfers
 */
app.post('/admin/resume', async (req: Request, res: Response) => {
  try {
    console.log('[API] Resume processing requested');

    if (!transferService) {
      logApiEvent({
        method: 'POST',
        path: '/admin/resume',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    await transferService.resumeProcessing();

    logApiEvent({
      method: 'POST',
      path: '/admin/resume',
      status: 200,
      message: 'Transfer processing resumed',
    });

    res.json({
      success: true,
      message: 'Transfer processing resumed',
    });
  } catch (error: any) {
    console.error('[API] Resume request failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/admin/resume',
      status: 500,
      message: 'Resume request failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Save load test result to history
 */
app.post('/load-test/save', async (req: Request, res: Response) => {
  try {
    const result = req.body;

    console.log('[API] Saving load test result to history');

    if (!transferService) {
      logApiEvent({
        method: 'POST',
        path: '/load-test/save',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    await transferService.saveLoadTestResult(result);

    logApiEvent({
      method: 'POST',
      path: '/load-test/save',
      status: 200,
      message: 'Load test result saved successfully',
      metadata: {
        totalTransfers: result.totalTransfers,
        successful: result.successful,
        duration: result.duration,
      },
    });

    res.json({
      success: true,
      message: 'Load test result saved successfully',
    });
  } catch (error: any) {
    console.error('[API] Save load test result failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/load-test/save',
      status: 500,
      message: 'Save load test result failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Get load test history
 */
app.get('/load-test/history', async (req: Request, res: Response) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;

    console.log('[API] Load test history requested');

    if (!transferService) {
      logApiEvent({
        method: 'GET',
        path: '/load-test/history',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    const history = await transferService.getLoadTestHistory(limit);

    logApiEvent({
      method: 'GET',
      path: '/load-test/history',
      status: 200,
      message: 'Load test history fetched',
      metadata: { count: history.length },
    });

    res.json({ history });
  } catch (error: any) {
    console.error('[API] Load test history request failed:', error.message);
    logApiEvent({
      method: 'GET',
      path: '/load-test/history',
      status: 500,
      message: 'Load test history request failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Start a new load test run
 */
app.post('/load-test/start', async (req: Request, res: Response) => {
  try {
    const { targetTransfers, concurrency, batchSize } = req.body;

    console.log('[API] Start load test run requested');

    if (!transferService) {
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    const testId = await transferService.startLoadTestRun(
      targetTransfers || 60000,
      concurrency || 10,
      batchSize || 100
    );

    res.json({
      success: true,
      testId,
      message: 'Load test run started',
    });
  } catch (error: any) {
    console.error('[API] Start load test run failed:', error.message);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * End the current load test run
 */
app.post('/load-test/end', async (req: Request, res: Response) => {
  try {
    console.log('[API] End load test run requested');

    if (!transferService) {
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    await transferService.endLoadTestRun();

    res.json({
      success: true,
      message: 'Load test run ended',
    });
  } catch (error: any) {
    console.error('[API] End load test run failed:', error.message);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Get all load test runs from MySQL
 */
app.get('/load-test/runs', async (req: Request, res: Response) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string) : 50;

    console.log('[API] Load test runs requested');

    if (!transferService) {
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    const runs = await transferService.getLoadTestRuns(limit);

    res.json({ runs });
  } catch (error: any) {
    console.error('[API] Load test runs request failed:', error.message);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Get detailed load test run data (run + logs + timeline)
 */
app.get('/load-test/runs/:testId', async (req: Request, res: Response) => {
  try {
    const testId = req.params.testId;

    console.log('[API] Load test run details requested:', testId);

    if (!transferService) {
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    const details = await transferService.getLoadTestRunDetails(testId);

    if (!details || !details.run) {
      return res.status(404).json({
        error: 'Load test run not found',
      });
    }

    res.json(details);
  } catch (error: any) {
    console.error('[API] Load test run details request failed:', error.message);
    res.status(500).json({
      error: error.message,
    });
  }
});

/**
 * Register an account in the FT contract
 */
app.post('/admin/register', async (req: Request, res: Response) => {
  try {
    const { account_id } = req.body;

    console.log('[API] Register account requested:', account_id);

    if (!account_id) {
      logApiEvent({
        method: 'POST',
        path: '/admin/register',
        status: 400,
        message: 'Missing account_id',
      });
      return res.status(400).json({
        error: 'account_id is required',
      });
    }

    if (!transferService) {
      logApiEvent({
        method: 'POST',
        path: '/admin/register',
        status: 503,
        message: 'Transfer service not initialized',
      });
      return res.status(503).json({
        error: 'Transfer service not initialized',
      });
    }

    await transferService.registerAccount(account_id);

    logApiEvent({
      method: 'POST',
      path: '/admin/register',
      status: 200,
      message: `Account ${account_id} registered successfully`,
      metadata: { account_id },
    });

    res.json({
      success: true,
      message: `Account ${account_id} registered in FT contract`,
      account_id,
    });
  } catch (error: any) {
    console.error('[API] Register request failed:', error.message);
    logApiEvent({
      method: 'POST',
      path: '/admin/register',
      status: 500,
      message: 'Register request failed',
      metadata: { error: error.message },
    });
    res.status(500).json({
      error: error.message,
    });
  }
});
