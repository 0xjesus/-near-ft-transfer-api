/**
 * NEAR Protocol Gas Constants
 *
 * NEAR uses TGas (Tera Gas) as the unit of gas measurement
 * 1 TGas = 1,000,000,000,000 (1 trillion) gas units
 */

// Maximum gas allowed per transaction in NEAR Protocol
export const NEAR_MAX_GAS_PER_TRANSACTION = BigInt('300000000000000'); // 300 TGas

// Gas required for a single FT transfer action
// ft_transfer typically requires 2-5 TGas, we use 3 TGas for safety margin
export const GAS_PER_FT_TRANSFER = BigInt('3000000000000'); // 3 TGas

// Gas buffer to account for transaction overhead and variability
// This ensures we stay well below the limit
export const GAS_SAFETY_BUFFER = BigInt('10000000000000'); // 10 TGas

// Effective maximum gas we'll use (300 - 10 = 290 TGas)
export const EFFECTIVE_MAX_GAS = NEAR_MAX_GAS_PER_TRANSACTION - GAS_SAFETY_BUFFER;

/**
 * Calculate the maximum number of transfers that can fit in a single transaction
 * based on gas limits
 */
export function calculateMaxTransfersPerBatch(): number {
  const maxTransfers = Number(EFFECTIVE_MAX_GAS / GAS_PER_FT_TRANSFER);
  return Math.floor(maxTransfers);
}

/**
 * Calculate total gas required for a batch of transfers
 */
export function calculateBatchGas(transferCount: number): bigint {
  return GAS_PER_FT_TRANSFER * BigInt(transferCount);
}

/**
 * Validate that a batch size won't exceed gas limits
 */
export function validateBatchGas(transferCount: number): boolean {
  const totalGas = calculateBatchGas(transferCount);
  return totalGas <= EFFECTIVE_MAX_GAS;
}
