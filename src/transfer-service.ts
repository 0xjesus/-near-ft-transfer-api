import * as nearAPI from 'near-api-js';
import PQueue from 'p-queue';
import { Config, TransferRequest, TransferResponse, BatchTransfer } from './types';
import { PersistenceManager } from './persistence';
import { SQLiteStorage } from './sqlite-storage';
import { randomBytes } from 'crypto';
import { logComponent } from './logger';
import {
  GAS_PER_FT_TRANSFER,
  calculateBatchGas,
  validateBatchGas,
  calculateMaxTransfersPerBatch,
} from './gas-constants';

export class TransferService {
  private config: Config;
  private near!: nearAPI.Near;
  private accountPool: nearAPI.Account[] = [];
  private currentAccountIndex: number = 0;
  private persistence!: PersistenceManager;
  private sqliteStorage?: SQLiteStorage;
  private transferQueue: BatchTransfer[] = [];
  private processingQueue: PQueue;
  private transfers: Map<string, TransferResponse> = new Map();
  private batchTimer?: NodeJS.Timeout;
  private completedTimestamps: number[] = [];
  private readonly benchmarkTargetTransfers: number;
  private readonly benchmarkDurationSeconds: number;
  private readonly benchmarkConcurrency: number;
  private readonly throughputWindowMs: number;
  private isProcessingStopped: boolean = false;
  private currentTestId?: string;
  private metricsInterval?: NodeJS.Timeout;
  // Balance cache to avoid RPC rate limiting
  private balanceCache: Map<string, { balance: string; timestamp: number }> = new Map();
  private readonly BALANCE_CACHE_TTL_MS = 30000; // 30 seconds cache

  constructor(config: Config) {
    this.config = config;
    // Use configured concurrent batch processing for high throughput
    this.processingQueue = new PQueue({
      concurrency: this.config.maxConcurrentBatches
    });

    logComponent('TRANSFER_SERVICE', `Initialized with concurrent processing (concurrency: ${this.config.maxConcurrentBatches})`, {
      concurrency: this.config.maxConcurrentBatches,
    });

    this.benchmarkTargetTransfers = parseInt(
      process.env.BENCHMARK_TARGET_TRANSFERS || '60000',
      10
    );
    this.benchmarkDurationSeconds = parseInt(
      process.env.BENCHMARK_DURATION_SECONDS || `${10 * 60}`,
      10
    );
    this.benchmarkConcurrency = parseInt(
      process.env.BENCHMARK_CONCURRENCY || '10',
      10
    );
    this.throughputWindowMs = parseInt(
      process.env.BENCHMARK_THROUGHPUT_WINDOW_MS || '60000',
      10
    );
  }

  async initialize(): Promise<void> {
    logComponent('TRANSFER_SERVICE', 'Initializing NEAR connection...');

    // Handle both single key and multiple keys
    const privateKeys = Array.isArray(this.config.senderPrivateKey)
      ? this.config.senderPrivateKey
      : [this.config.senderPrivateKey];

    logComponent('TRANSFER_SERVICE', `Initializing with ${privateKeys.length} access keys for concurrent processing`);

    // Create account pool - one Account instance per private key for independent nonce management
    for (let i = 0; i < privateKeys.length; i++) {
      const privateKey = privateKeys[i];
      const keyPair = nearAPI.utils.KeyPair.fromString(privateKey as any);
      const keyStore = new nearAPI.keyStores.InMemoryKeyStore();
      await keyStore.setKey(this.config.network, this.config.senderAccountId, keyPair);

      const near = await nearAPI.connect({
        networkId: this.config.network,
        keyStore,
        nodeUrl: this.config.rpcUrl,
        headers: {},
      });

      const account = await near.account(this.config.senderAccountId);
      this.accountPool.push(account);

      logComponent('TRANSFER_SERVICE', `Initialized access key ${i + 1}/${privateKeys.length} for ${this.config.senderAccountId}`, {
        keyIndex: i,
        publicKey: keyPair.getPublicKey().toString(),
      });
    }

    // Store a reference to near connection (using the first one for general operations)
    const keyPair = nearAPI.utils.KeyPair.fromString(privateKeys[0] as any);
    const keyStore = new nearAPI.keyStores.InMemoryKeyStore();
    await keyStore.setKey(this.config.network, this.config.senderAccountId, keyPair);

    this.near = await nearAPI.connect({
      networkId: this.config.network,
      keyStore,
      nodeUrl: this.config.rpcUrl,
      headers: {},
    });

    logComponent('TRANSFER_SERVICE', `🔗 Connected to NEAR network: ${this.config.network}`, {
      network: this.config.network,
      accountPoolSize: this.accountPool.length,
    });

    logComponent(
      'TRANSFER_SERVICE',
      `✅ Account pool ready: ${this.accountPool.length} independent access keys configured for parallel processing`,
      {
        poolSize: this.accountPool.length,
        accountId: this.config.senderAccountId,
        concurrency: this.config.maxConcurrentBatches,
      }
    );

    // Initialize persistence manager
    this.persistence = new PersistenceManager(this.config.redisUrl);

    // Initialize SQLite storage (always available, no external daemon needed)
    this.sqliteStorage = new SQLiteStorage(this.config.sqliteDbPath || './data/near_ft_transfer.db');
    await this.sqliteStorage.initialize();
    logComponent('TRANSFER_SERVICE', '✅ SQLite storage initialized');

    // Clear Redis cache on startup
    await this.persistence.clearCache();
    logComponent('TRANSFER_SERVICE', 'Redis cache cleared on startup');

    // Recover pending transfers from Redis (will be empty after clear)
    const recoveredTransfers = await this.persistence.recoverQueue();
    for (const transfer of recoveredTransfers) {
      this.transferQueue.push(transfer);
    }
    logComponent(
      'TRANSFER_SERVICE',
      `Recovered ${recoveredTransfers.length} pending transfers from persistence`,
      { recoveredTransfers: recoveredTransfers.length }
    );

    // Recover transfer statuses
    const recoveredStatuses = await this.persistence.getAllTransferStatuses();
    this.transfers = recoveredStatuses;
    logComponent(
      'TRANSFER_SERVICE',
      `Recovered ${recoveredStatuses.size} transfer statuses from persistence`,
      { recoveredStatuses: recoveredStatuses.size }
    );

    for (const transfer of this.transfers.values()) {
      if (transfer.status === 'confirmed' && transfer.completed_at) {
        this.recordCompletion(transfer.completed_at);
      }
    }

    // Start batch processing timer
    this.startBatchProcessing();

    logComponent('TRANSFER_SERVICE', 'Initialization complete');
  }

  /**
   * Queue a transfer request
   */
  async queueTransfer(request: TransferRequest): Promise<TransferResponse> {
    const transferId = this.generateTransferId();
    const now = Date.now();

    const batchTransfer: BatchTransfer = {
      id: transferId,
      receiver_id: request.receiver_id,
      amount: request.amount,
      memo: request.memo,
      timestamp: now,
      retries: 0,
    };

    this.transferQueue.push(batchTransfer);

    const response: TransferResponse = {
      transfer_id: transferId,
      status: 'queued',
      receiver_id: request.receiver_id,
      amount: request.amount,
      memo: request.memo,
      queued_at: now,
    };

    this.transfers.set(transferId, response);

    // Persist to Redis for durability
    await this.persistence.saveToQueue(batchTransfer);
    await this.persistence.saveTransferStatus(transferId, response);

    logComponent(
      'TRANSFER_SERVICE',
      `Queued transfer ${transferId} to ${request.receiver_id} for ${request.amount} tokens (queue size: ${this.transferQueue.length})`,
      {
        transferId,
        receiver: request.receiver_id,
        amount: request.amount,
        queueSize: this.transferQueue.length,
      }
    );

    // If queue is full, process immediately
    if (this.transferQueue.length >= this.config.maxBatchSize) {
      logComponent(
        'TRANSFER_SERVICE',
        `⚡ Queue full (${this.transferQueue.length}/${this.config.maxBatchSize}), triggering immediate batch processing`,
        {
          queueSize: this.transferQueue.length,
          maxBatchSize: this.config.maxBatchSize,
          processingQueueSize: this.processingQueue.size,
          pendingQueueSize: this.processingQueue.pending,
        }
      );
      this.processBatch();
    }

    return response;
  }

  /**
   * Start the batch processing timer
   */
  private startBatchProcessing(): void {
    this.batchTimer = setInterval(() => {
      if (this.transferQueue.length > 0) {
        logComponent(
          'TRANSFER_SERVICE',
          `Batch interval triggered (queue size: ${this.transferQueue.length})`,
          { queueSize: this.transferQueue.length }
        );
        this.processBatch();
      }
    }, this.config.batchIntervalMs);

    logComponent(
      'TRANSFER_SERVICE',
      `Batch processing started (interval: ${this.config.batchIntervalMs}ms)`,
      { batchIntervalMs: this.config.batchIntervalMs }
    );
  }

  /**
   * Process a batch of transfers
   */
  private processBatch(): void {
    if (this.transferQueue.length === 0) {
      return;
    }

    // Check if processing is stopped
    if (this.isProcessingStopped) {
      logComponent(
        'TRANSFER_SERVICE',
        'Processing is stopped, skipping batch',
        { queueSize: this.transferQueue.length }
      );
      return;
    }

    // Calculate safe batch size based on gas limits
    const maxSafeBatchSize = calculateMaxTransfersPerBatch();
    const batchSize = Math.min(
      this.config.maxBatchSize,
      maxSafeBatchSize,
      this.transferQueue.length
    );

    // Validate the batch size won't exceed gas limits
    if (!validateBatchGas(batchSize)) {
      logComponent(
        'TRANSFER_SERVICE',
        `Batch size ${batchSize} would exceed gas limits, reducing to safe size`,
        {
          requestedSize: batchSize,
          maxSafeSize: maxSafeBatchSize,
        },
        'warn'
      );
      // This should never happen due to the min() above, but safety check
      return;
    }

    const batch = this.transferQueue.splice(0, batchSize);
    const totalGas = calculateBatchGas(batch.length);

    logComponent(
      'TRANSFER_SERVICE',
      `Processing batch of ${batch.length} transfers (${this.transferQueue.length} remaining in queue)`,
      {
        batchSize: batch.length,
        remainingQueue: this.transferQueue.length,
        totalGas: totalGas.toString(),
        gasPerTransfer: GAS_PER_FT_TRANSFER.toString(),
      }
    );

    // Add to processing queue
    this.processingQueue.add(() => this.executeBatch(batch));
  }

  /**
   * Get next account from pool using round-robin rotation
   */
  private getNextAccount(): nearAPI.Account {
    const account = this.accountPool[this.currentAccountIndex];
    this.currentAccountIndex = (this.currentAccountIndex + 1) % this.accountPool.length;
    return account;
  }

/**
 * Execute a batch of transfers as a single transaction
 */
private async executeBatch(batch: BatchTransfer[]): Promise<void> {
  const batchId = this.generateBatchId();
  const batchStartTime = Date.now();
  const accountIndex = this.currentAccountIndex;
  const account = this.getNextAccount();

  logComponent(
    'TRANSFER_SERVICE',
    `🚀 [BATCH START] ${batchId} | Account #${accountIndex}/${this.accountPool.length} | ${batch.length} transfers | Queue: ${this.transferQueue.length}`,
    {
      batchId,
      batchSize: batch.length,
      accountIndex,
      totalAccounts: this.accountPool.length,
      queueSize: this.transferQueue.length,
      timestamp: new Date().toISOString()
    }
  );

  // Update all transfers to processing status
  for (const transfer of batch) {
    const response = this.transfers.get(transfer.id);
    if (response) {
      response.status = 'processing';
      response.processing_at = Date.now();
      await this.persistence.saveTransferStatus(transfer.id, response);
      logComponent(
        'TRANSFER_SERVICE',
        `Transfer ${transfer.id} status: queued -> processing`,
        { transferId: transfer.id }
      );
    }
  }

  try {
    // Validate batch size against gas limits before creating actions
    if (!validateBatchGas(batch.length)) {
      const error = new Error(
        `Batch size ${batch.length} exceeds gas limit. Max: ${calculateMaxTransfersPerBatch()}`
      );
      logComponent(
        'TRANSFER_SERVICE',
        `Gas limit validation failed for batch ${batchId}`,
        {
          batchId,
          batchSize: batch.length,
          maxAllowed: calculateMaxTransfersPerBatch(),
          totalGas: calculateBatchGas(batch.length).toString(),
        },
        'error'
      );
      throw error;
    }

    const totalGas = calculateBatchGas(batch.length);
    logComponent(
      'TRANSFER_SERVICE',
      `Creating ${batch.length} actions with total gas: ${totalGas.toString()}`,
      {
        batchId,
        batchSize: batch.length,
        gasPerTransfer: GAS_PER_FT_TRANSFER.toString(),
        totalGas: totalGas.toString(),
      }
    );

    // Create actions for all transfers in the batch
    const actions: nearAPI.transactions.Action[] = batch.map(transfer => {
      logComponent(
        'TRANSFER_SERVICE',
        `Adding ft_transfer action: ${transfer.receiver_id} <- ${transfer.amount}`,
        {
          receiver: transfer.receiver_id,
          amount: transfer.amount,
          memo: transfer.memo,
          batchId,
        }
      );
      return nearAPI.transactions.functionCall(
        'ft_transfer',
        {
          receiver_id: transfer.receiver_id,
          amount: transfer.amount,
          memo: transfer.memo || null,
        },
        GAS_PER_FT_TRANSFER, // Use constant: 15 TGas per transfer
        BigInt('1') // 1 yoctoNEAR deposit
      );
    });

    logComponent(
      'TRANSFER_SERVICE',
      `Sending transaction with ${actions.length} actions for batch ${batchId}`,
      {
        batchId,
        actionCount: actions.length,
      }
    );

    // Use Account.signAndSendTransaction which handles serialization correctly
    const txStartTime = Date.now();
    logComponent(
      'TRANSFER_SERVICE',
      `📤 [TX SENDING] ${batchId} | Account #${accountIndex} | ${actions.length} actions`,
      { batchId, accountIndex, actionCount: actions.length }
    );

    const result = await account.signAndSendTransaction({
      receiverId: this.config.ftContractId,
      actions: actions,
    });

    const txDuration = Date.now() - txStartTime;
    logComponent(
      'TRANSFER_SERVICE',
      `✅ [TX SUCCESS] ${batchId} | Hash: ${result.transaction.hash} | Duration: ${txDuration}ms`,
      {
        batchId,
        transactionHash: result.transaction.hash,
        txDuration,
        accountIndex
      }
    );

    // Update all transfers to confirmed status
  for (const transfer of batch) {
    const response = this.transfers.get(transfer.id);
    if (response) {
      response.status = 'confirmed';
      response.transaction_hash = result.transaction.hash;
      const completedAt = Date.now();
      response.completed_at = completedAt;
      if (transfer.timestamp) {
        response.latency_ms = completedAt - transfer.timestamp;
      }
      this.recordCompletion(completedAt);
      await this.persistence.saveTransferStatus(transfer.id, response);

      // DISABLED: Individual transfer logging to SQLite during load tests to avoid bottleneck
      // The summary metrics are saved in the load_test_runs table instead
      // if (this.sqliteStorage && this.currentTestId) {
      //   await this.sqliteStorage.createTransferLog({
      //     test_id: this.currentTestId,
      //     transfer_id: transfer.id,
      //     status: 'confirmed',
      //     receiver_id: transfer.receiver_id,
      //     amount: transfer.amount,
      //     transaction_hash: result.transaction.hash,
      //     queued_at: new Date(transfer.timestamp),
      //     processing_at: response.processing_at ? new Date(response.processing_at) : undefined,
      //     completed_at: new Date(completedAt),
      //     latency_ms: response.latency_ms,
      //     retries: transfer.retries,
      //   });
      // }

        logComponent(
          'TRANSFER_SERVICE',
          `Transfer ${transfer.id} status: processing -> confirmed (tx: ${result.transaction.hash})`,
          { transferId: transfer.id, transactionHash: result.transaction.hash }
        );
    }
  }

    // Remove processed batch from Redis queue
    await this.persistence.removeBatchFromQueue(batch.length);

    const batchDuration = Date.now() - batchStartTime;
    const avgLatency = batch.reduce((sum, t) => {
      const resp = this.transfers.get(t.id);
      return sum + (resp?.latency_ms || 0);
    }, 0) / batch.length;

    logComponent(
      'TRANSFER_SERVICE',
      `🎉 [BATCH COMPLETE] ${batchId} | ${batch.length} transfers | Duration: ${batchDuration}ms | Avg Latency: ${avgLatency.toFixed(0)}ms`,
      {
        batchId,
        count: batch.length,
        batchDuration,
        avgLatency: Math.round(avgLatency),
        accountIndex
      }
    );

  } catch (error: any) {
    const batchDuration = Date.now() - batchStartTime;
    const errorType = error.type || error.name || 'Unknown';
    const isNonceError = error.message?.toLowerCase().includes('nonce') ||
                         error.toString().toLowerCase().includes('nonce');

    logComponent(
      'TRANSFER_SERVICE',
      `❌ [BATCH FAILED] ${batchId} | Account #${accountIndex} | Duration: ${batchDuration}ms | Error: ${error.message} ${isNonceError ? '⚠️ NONCE CONFLICT!' : ''}`,
      {
        batchId,
        accountIndex,
        batchDuration,
        errorType,
        errorMessage: error.message,
        isNonceError,
        stack: error.stack?.split('\n').slice(0, 3).join('\n'),
      },
      'error'
    );

    // Update all transfers to failed status
    for (const transfer of batch) {
      const response = this.transfers.get(transfer.id);
      if (response) {
        response.status = 'failed';
        response.error = error.message;
        const failedAt = Date.now();
        response.completed_at = failedAt;
        if (transfer.timestamp) {
          response.latency_ms = failedAt - transfer.timestamp;
        }
        await this.persistence.saveTransferStatus(transfer.id, response);

        // DISABLED: Individual transfer logging to SQLite during load tests to avoid bottleneck
        // The summary metrics are saved in the load_test_runs table instead
        // if (this.sqliteStorage && this.currentTestId) {
        //   await this.sqliteStorage.createTransferLog({
        //     test_id: this.currentTestId,
        //     transfer_id: transfer.id,
        //     status: 'failed',
        //     receiver_id: transfer.receiver_id,
        //     amount: transfer.amount,
        //     error: error.message,
        //     queued_at: new Date(transfer.timestamp),
        //     processing_at: response.processing_at ? new Date(response.processing_at) : undefined,
        //     completed_at: new Date(failedAt),
        //     latency_ms: response.latency_ms,
        //     retries: transfer.retries,
        //   });
        // }

        logComponent(
          'TRANSFER_SERVICE',
          `Transfer ${transfer.id} status: processing -> failed (${error.message})`,
          { transferId: transfer.id, error: error.message },
          'warn'
        );
      }
    }

    // Remove failed batch from queue first
    await this.persistence.removeBatchFromQueue(batch.length);

    // Intelligent retry strategy with exponential backoff
    const errorMessage = error.message?.toLowerCase() || '';
    const errorString = error.toString().toLowerCase();
    const isRetryable = this.isRetryableError(error);
    const isNonceRetry = errorMessage.includes('nonce') || errorString.includes('nonce');

    if (isRetryable) {
      for (const transfer of batch) {
        // Increased to 10 retries for better success rate
        const maxRetries = isNonceRetry ? 15 : 10; // More retries for nonce errors

        if (transfer.retries < maxRetries) {
          transfer.retries++;
          transfer.timestamp = Date.now();

          // Optimized backoff: Start at 100ms, max 5s (was 1s → 30s)
          // For nonce errors, use faster backoff
          let backoffMs;
          if (isNonceRetry) {
            // Nonce errors: aggressive retry with short delays
            backoffMs = Math.min(50 * Math.pow(1.3, transfer.retries - 1), 2000);
          } else {
            // Other errors: standard backoff
            backoffMs = Math.min(100 * Math.pow(1.5, transfer.retries - 1), 5000);
          }

          setTimeout(async () => {
            this.transferQueue.push(transfer);
            await this.persistence.saveToQueue(transfer);
            logComponent(
              'TRANSFER_SERVICE',
              `Re-queued transfer ${transfer.id} (retry ${transfer.retries}/${maxRetries}) with ${backoffMs}ms backoff${isNonceRetry ? ' [NONCE]' : ''}`,
              { transferId: transfer.id, retries: transfer.retries, backoffMs, isNonceRetry }
            );
          }, backoffMs);
        } else {
          logComponent(
            'TRANSFER_SERVICE',
            `Transfer ${transfer.id} exhausted retries (${maxRetries})`,
            { transferId: transfer.id, maxRetries, isNonceRetry },
            'error'
          );
        }
      }
    } else {
      logComponent(
        'TRANSFER_SERVICE',
        `Non-retryable error, marking batch as permanently failed`,
        { batchId, error: error.message },
        'error'
      );
    }
  }
}

  /**
   * Track successful transfers for throughput calculations
   */
  private recordCompletion(timestamp: number): void {
    this.completedTimestamps.push(timestamp);
    const retentionWindow = Math.max(this.throughputWindowMs * 10, this.throughputWindowMs);
    const cutoff = timestamp - retentionWindow;
    while (this.completedTimestamps.length > 0 && this.completedTimestamps[0] < cutoff) {
      this.completedTimestamps.shift();
    }
  }

  /**
   * Calculate throughput (transfers per second) within the configured window
   */
  private calculateThroughput(now: number): number {
    const windowMs = Math.max(this.throughputWindowMs, 1000);
    const cutoff = now - windowMs;

    while (this.completedTimestamps.length > 0 && this.completedTimestamps[0] < cutoff) {
      this.completedTimestamps.shift();
    }

    const windowSeconds = windowMs / 1000;
    if (windowSeconds <= 0) {
      return 0;
    }

    return this.completedTimestamps.length / windowSeconds;
  }

  private getBenchmarkData() {
    return {
      targetTransfers: this.benchmarkTargetTransfers,
      concurrentRequests: this.benchmarkConcurrency,
      durationSeconds: this.benchmarkDurationSeconds,
    };
  }

  /**
   * Get transfer status
   */
  getTransferStatus(transferId: string): TransferResponse | undefined {
    return this.transfers.get(transferId);
  }

  /**
   * Get account balance for a specific account
   */
  async getAccountBalance(accountId: string): Promise<string> {
    try {
      const account = await this.near.account(accountId);
      const balance = await account.getAccountBalance();
      return balance.available;
    } catch (error: any) {
      logComponent(
        'TRANSFER_SERVICE',
        `Failed to get balance for ${accountId}: ${error.message}`,
        { accountId, error: error.message },
        'error'
      );
      throw error;
    }
  }

  /**
   * Get FT token balance for a specific account (with caching to avoid rate limiting)
   */
  async getFTBalance(accountId: string): Promise<string> {
    try {
      // Check cache first
      const cached = this.balanceCache.get(accountId);
      const now = Date.now();

      if (cached && (now - cached.timestamp) < this.BALANCE_CACHE_TTL_MS) {
        logComponent(
          'TRANSFER_SERVICE',
          `✓ Balance from cache for ${accountId}`,
          { accountId, balance: cached.balance, cacheAge: now - cached.timestamp }
        );
        return cached.balance;
      }

      // Fetch from RPC if cache miss or expired
      const account = await this.near.account(accountId);
      const result = await account.viewFunction({
        contractId: this.config.ftContractId,
        methodName: 'ft_balance_of',
        args: { account_id: accountId }
      });

      const balance = result as string;

      // Update cache
      this.balanceCache.set(accountId, { balance, timestamp: now });

      logComponent(
        'TRANSFER_SERVICE',
        `✓ Balance fetched from RPC for ${accountId}`,
        { accountId, balance }
      );

      return balance;
    } catch (error: any) {
      logComponent(
        'TRANSFER_SERVICE',
        `Failed to get FT balance for ${accountId}: ${error.message}`,
        { accountId, error: error.message },
        'error'
      );
      throw error;
    }
  }

  /**
   * Register an account in the FT contract (storage_deposit)
   */
  async registerAccount(accountId: string): Promise<boolean> {
    try {
      logComponent(
        'TRANSFER_SERVICE',
        `Registering account ${accountId} in FT contract`,
        { accountId, ftContract: this.config.ftContractId }
      );

      const result = await this.accountPool[0].functionCall({
        contractId: this.config.ftContractId,
        methodName: 'storage_deposit',
        args: {
          account_id: accountId,
          registration_only: true
        },
        gas: BigInt('30000000000000'), // 30 TGas
        attachedDeposit: BigInt('1250000000000000000000') // 0.00125 NEAR for storage
      });

      logComponent(
        'TRANSFER_SERVICE',
        `Successfully registered ${accountId} in FT contract`,
        { accountId, txHash: result.transaction.hash }
      );

      return true;
    } catch (error: any) {
      logComponent(
        'TRANSFER_SERVICE',
        `Failed to register ${accountId}: ${error.message}`,
        { accountId, error: error.message },
        'error'
      );
      throw error;
    }
  }

  /**
   * Get service statistics
   */
  getStats() {
    const now = Date.now();
    let successful = 0;
    let failed = 0;
    let pending = 0;
    let processing = 0;
    let latencySum = 0;
    let latencyCount = 0;

    for (const transfer of this.transfers.values()) {
      switch (transfer.status) {
        case 'confirmed':
          successful++;
          if (typeof transfer.latency_ms === 'number') {
            latencySum += transfer.latency_ms;
            latencyCount++;
          }
          break;
        case 'failed':
          failed++;
          break;
        case 'processing':
        case 'sent':
          processing++;
          break;
        default:
          pending++;
          break;
      }
    }

    const totalTransfers = this.transfers.size;
    const queueSize = this.transferQueue.length;
    const successRate = totalTransfers > 0 ? (successful / totalTransfers) * 100 : 0;
    const avgProcessingTime = latencyCount > 0 ? latencySum / latencyCount : 0;
    const throughput = this.calculateThroughput(now);

    return {
      stats: {
        totalTransfers,
        successfulTransfers: successful,
        failedTransfers: failed,
        successRate,
        throughput,
        queueSize,
        pendingTransfers: pending,
        processingTransfers: processing,
        averageProcessingTime: avgProcessingTime,
      },
      processingMode: 'sequential',
      benchmark: this.getBenchmarkData(),
      timestamp: new Date(now).toISOString(),
    };
  }

  /**
   * Generate a unique transfer ID
   */
  private generateTransferId(): string {
    return `tx_${Date.now()}_${randomBytes(8).toString('hex')}`;
  }

  /**
   * Generate a unique batch ID
   */
  private generateBatchId(): string {
    return `batch_${Date.now()}_${randomBytes(4).toString('hex')}`;
  }

  /**
   * Clear all transfers and Redis cache
   */
  async clearAll(): Promise<void> {
    logComponent('TRANSFER_SERVICE', 'Clearing all transfers and cache...');

    // Clear in-memory state
    this.transferQueue = [];
    this.transfers.clear();
    this.completedTimestamps = [];

    // Clear Redis cache
    await this.persistence.clearCache();

    logComponent('TRANSFER_SERVICE', 'All transfers and cache cleared');
  }

  /**
   * Stop processing transfers (pause)
   */
  async stopProcessing(): Promise<void> {
    logComponent('TRANSFER_SERVICE', 'Stopping transfer processing...');
    this.isProcessingStopped = true;

    // Wait for current processing to complete
    await this.processingQueue.onIdle();

    logComponent('TRANSFER_SERVICE', 'Transfer processing stopped');
  }

  /**
   * Resume processing transfers
   */
  async resumeProcessing(): Promise<void> {
    logComponent('TRANSFER_SERVICE', 'Resuming transfer processing...');
    this.isProcessingStopped = false;

    // Process any pending transfers
    if (this.transferQueue.length > 0) {
      this.processBatch();
    }

    logComponent('TRANSFER_SERVICE', 'Transfer processing resumed');
  }

  /**
   * Determine if an error is retryable
   */
  private isRetryableError(error: any): boolean {
    const errorMessage = error.message?.toLowerCase() || '';
    const errorString = error.toString().toLowerCase();

    // Network errors are retryable
    if (errorMessage.includes('timeout') ||
        errorMessage.includes('network') ||
        errorMessage.includes('econnrefused') ||
        errorMessage.includes('enotfound') ||
        errorMessage.includes('etimedout') ||
        errorMessage.includes('econnreset') ||
        errorString.includes('fetch failed')) {
      return true;
    }

    // RPC errors that are retryable
    if (errorMessage.includes('request failed') ||
        errorMessage.includes('internal error') ||
        errorMessage.includes('service unavailable') ||
        errorMessage.includes('502') ||
        errorMessage.includes('503') ||
        errorMessage.includes('504') ||
        errorMessage.includes('rate limit') ||
        errorMessage.includes('too many requests') ||
        errorMessage.includes('429')) {
      return true;
    }

    // Nonce errors are ALWAYS retryable
    if (errorMessage.includes('nonce') ||
        errorMessage.includes('invalid transaction') ||
        errorString.includes('nonce')) {
      return true;
    }

    // Temporary blockchain errors
    if (errorMessage.includes('block not found') ||
        errorMessage.includes('unknown block') ||
        errorMessage.includes('chunk missing')) {
      return true;
    }

    // Non-retryable errors (configuration, contract issues)
    if (errorMessage.includes('invalid account') ||
        errorMessage.includes('unauthorized') ||
        errorMessage.includes('insufficient funds') ||
        errorMessage.includes('insufficient balance') ||
        (errorMessage.includes('account') && errorMessage.includes('does not exist'))) {
      return false;
    }

    // Default: retry (conservative approach)
    return true;
  }

  /**
   * Start a load test run
   */
  async startLoadTestRun(targetTransfers: number, concurrency: number, batchSize: number): Promise<string> {
    const testId = `test_${Date.now()}_${randomBytes(4).toString('hex')}`;
    this.currentTestId = testId;

    if (this.sqliteStorage) {
      await this.sqliteStorage.createLoadTestRun({
        test_id: testId,
        started_at: new Date(),
        target_transfers: targetTransfers,
        total_transfers: 0,
        successful_transfers: 0,
        failed_transfers: 0,
        success_rate: 0,
        transfers_per_second: 0,
        avg_latency_ms: 0,
        concurrency,
        batch_size: batchSize,
        config: {
          network: this.config.network,
          rpcUrl: this.config.rpcUrl,
          ftContractId: this.config.ftContractId,
          maxConcurrentBatches: this.config.maxConcurrentBatches,
        },
      });

      // Start metrics collection every 30 seconds (reduced from 5s to avoid I/O bottleneck)
      this.metricsInterval = setInterval(() => {
        this.saveMetricsSnapshot();
      }, 30000);

      logComponent('TRANSFER_SERVICE', `📊 Started load test run: ${testId}`);
    }

    return testId;
  }

  /**
   * End a load test run
   */
  async endLoadTestRun(): Promise<void> {
    if (!this.currentTestId || !this.sqliteStorage) return;

    // Stop metrics collection
    if (this.metricsInterval) {
      clearInterval(this.metricsInterval);
      this.metricsInterval = undefined;
    }

    const stats = this.getStats();
    const latencies = Array.from(this.transfers.values())
      .filter((t) => t.status === 'confirmed' && typeof t.latency_ms === 'number')
      .map((t) => t.latency_ms!)
      .sort((a, b) => a - b);

    const p50 = latencies.length > 0 ? latencies[Math.floor(latencies.length * 0.5)] : 0;
    const p95 = latencies.length > 0 ? latencies[Math.floor(latencies.length * 0.95)] : 0;
    const p99 = latencies.length > 0 ? latencies[Math.floor(latencies.length * 0.99)] : 0;
    const max = latencies.length > 0 ? latencies[latencies.length - 1] : 0;

    const testRun = await this.sqliteStorage.getLoadTestRun(this.currentTestId);
    if (testRun) {
      const duration = Math.floor((Date.now() - new Date(testRun.started_at).getTime()) / 1000);

      await this.sqliteStorage.updateLoadTestRun(this.currentTestId, {
        ended_at: new Date(),
        duration_seconds: duration,
        total_transfers: stats.stats.totalTransfers,
        successful_transfers: stats.stats.successfulTransfers,
        failed_transfers: stats.stats.failedTransfers,
        success_rate: stats.stats.successRate,
        transfers_per_second: stats.stats.throughput,
        avg_latency_ms: stats.stats.averageProcessingTime,
        p50_latency_ms: p50,
        p95_latency_ms: p95,
        p99_latency_ms: p99,
        max_latency_ms: max,
      });

      logComponent('TRANSFER_SERVICE', `📊 Ended load test run: ${this.currentTestId}`);
    }

    this.currentTestId = undefined;
  }

  /**
   * Save metrics snapshot
   */
  private async saveMetricsSnapshot(): Promise<void> {
    if (!this.currentTestId || !this.sqliteStorage) return;

    const now = Date.now();
    const stats = this.getStats();

    await this.sqliteStorage.saveMetricsSnapshot(this.currentTestId, new Date(), {
      transfers_completed: stats.stats.successfulTransfers,
      throughput: stats.stats.throughput,
      avg_latency_ms: stats.stats.averageProcessingTime,
      success_rate: stats.stats.successRate,
      queue_size: stats.stats.queueSize,
    });
  }

  /**
   * Save load test result to history
   */
  async saveLoadTestResult(result: any): Promise<void> {
    await this.persistence.saveLoadTestResult(result);
  }

  /**
   * Get load test history
   */
  async getLoadTestHistory(limit?: number): Promise<any[]> {
    return await this.persistence.getLoadTestHistory(limit);
  }

  /**
   * Get load test runs from SQLite
   */
  async getLoadTestRuns(limit: number = 50): Promise<any[]> {
    if (!this.sqliteStorage) return [];
    return await this.sqliteStorage.getLoadTestRuns(limit);
  }

  /**
   * Get load test run details
   */
  async getLoadTestRunDetails(testId: string): Promise<any> {
    if (!this.sqliteStorage) return null;

    const run = await this.sqliteStorage.getLoadTestRun(testId);
    const logs = await this.sqliteStorage.getTransferLogs(testId, 10000);
    const timeline = await this.sqliteStorage.getMetricsTimeline(testId);

    return {
      run,
      logs,
      timeline,
    };
  }

  /**
   * Cleanup
   */
  async shutdown(): Promise<void> {
    logComponent('TRANSFER_SERVICE', 'Shutting down...');
    if (this.batchTimer) {
      clearInterval(this.batchTimer);
    }
    if (this.metricsInterval) {
      clearInterval(this.metricsInterval);
    }
    await this.processingQueue.onIdle();
    await this.persistence.close();
    if (this.sqliteStorage) {
      await this.sqliteStorage.close();
    }
    logComponent('TRANSFER_SERVICE', 'Shutdown complete');
  }
}
