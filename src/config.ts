import dotenv from 'dotenv';
import { Config } from './types';
import { calculateMaxTransfersPerBatch, validateBatchGas } from './gas-constants';

dotenv.config();

export function getConfig(): Config {
  // Calculate the maximum safe batch size based on gas limits
  const gasBasedMaxBatchSize = calculateMaxTransfersPerBatch();

  // User can set MAX_BATCH_SIZE, but it will be capped by gas limits
  const requestedBatchSize = parseInt(process.env.MAX_BATCH_SIZE || '100', 10);
  const safeBatchSize = Math.min(requestedBatchSize, gasBasedMaxBatchSize);

  // Parse private keys - support both single key and comma-separated multiple keys
  const privateKeyEnv = process.env.SENDER_PRIVATE_KEY || '';
  const senderPrivateKey = privateKeyEnv.includes(',')
    ? privateKeyEnv.split(',').map(k => k.trim())
    : privateKeyEnv;

  const config: Config = {
    network: process.env.NETWORK || 'testnet',
    rpcUrl: process.env.RPC_URL || 'https://rpc.testnet.near.org',
    senderAccountId: process.env.SENDER_ACCOUNT_ID || '',
    senderPrivateKey,
    ftContractId: process.env.FT_CONTRACT_ID || '',
    port: parseInt(process.env.PORT || '3000', 10),
    apiHost: process.env.API_HOST || '0.0.0.0',
    maxBatchSize: safeBatchSize,
    maxConcurrentBatches: parseInt(process.env.MAX_CONCURRENT_BATCHES || '10', 10),
    accessKeyCount: parseInt(process.env.ACCESS_KEY_COUNT || '10', 10),
    batchIntervalMs: parseInt(process.env.BATCH_INTERVAL_MS || '100', 10),
    redisUrl: process.env.REDIS_URL,
    sqliteDbPath: process.env.SQLITE_DB_PATH || './data/near_ft_transfer.db',
  };

  console.log('[CONFIG] Loaded configuration:', {
    network: config.network,
    rpcUrl: config.rpcUrl,
    senderAccountId: config.senderAccountId,
    ftContractId: config.ftContractId,
    port: config.port,
    maxBatchSize: config.maxBatchSize,
    maxConcurrentBatches: config.maxConcurrentBatches,
    accessKeyCount: config.accessKeyCount,
    batchIntervalMs: config.batchIntervalMs,
    redisUrl: config.redisUrl || 'redis://localhost:6379 (default)',
    sqliteDbPath: config.sqliteDbPath,
  });

  // Log gas limit information
  if (requestedBatchSize > gasBasedMaxBatchSize) {
    console.log('[CONFIG] ⚠️  MAX_BATCH_SIZE adjusted for gas limits:', {
      requested: requestedBatchSize,
      adjusted: safeBatchSize,
      reason: 'NEAR Protocol gas limit (300 TGas)',
      gasPerTransfer: '15 TGas',
      maxGasPerTx: '300 TGas',
    });
  } else {
    console.log('[CONFIG] ✓ Batch size within gas limits:', {
      maxBatchSize: config.maxBatchSize,
      gasBasedLimit: gasBasedMaxBatchSize,
      gasPerTransfer: '15 TGas',
    });
  }

  return config;
}

export function validateConfig(config: Config): void {
  const errors: string[] = [];

  if (!config.senderAccountId) {
    errors.push('SENDER_ACCOUNT_ID is required');
  }
  if (!config.senderPrivateKey) {
    errors.push('SENDER_PRIVATE_KEY is required');
  }
  if (!config.ftContractId) {
    errors.push('FT_CONTRACT_ID is required');
  }
  if (!config.rpcUrl) {
    errors.push('RPC_URL is required');
  }

  if (errors.length > 0) {
    console.error('[CONFIG] Validation errors:');
    errors.forEach(err => console.error(`  - ${err}`));
    throw new Error('Configuration validation failed');
  }

  console.log('[CONFIG] Configuration validated successfully');
}
