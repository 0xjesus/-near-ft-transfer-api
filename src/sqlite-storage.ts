import Database from 'better-sqlite3';
import { logComponent } from './logger';
import path from 'path';

export interface LoadTestRun {
  id?: number;
  test_id: string;
  started_at: Date;
  ended_at?: Date;
  duration_seconds?: number;
  target_transfers: number;
  total_transfers: number;
  successful_transfers: number;
  failed_transfers: number;
  success_rate: number;
  transfers_per_second: number;
  avg_latency_ms: number;
  p50_latency_ms?: number;
  p95_latency_ms?: number;
  p99_latency_ms?: number;
  max_latency_ms?: number;
  concurrency: number;
  batch_size: number;
  config?: any;
  metadata?: any;
}

export interface TransferLog {
  id?: number;
  test_id: string;
  transfer_id: string;
  status: 'queued' | 'processing' | 'sent' | 'confirmed' | 'failed';
  receiver_id: string;
  amount: string;
  transaction_hash?: string;
  error?: string;
  queued_at: Date;
  processing_at?: Date;
  completed_at?: Date;
  latency_ms?: number;
  retries: number;
}

export class SQLiteStorage {
  private db: Database.Database;
  private isConnected: boolean = false;

  constructor(dbPath: string = './data/near_ft_transfer.db') {
    // Ensure data directory exists
    const dir = path.dirname(dbPath);
    const fs = require('fs');
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(dbPath);

    // Performance optimizations
    this.db.pragma('journal_mode = WAL'); // Write-Ahead Logging for better concurrency
    this.db.pragma('synchronous = NORMAL'); // Faster writes
    this.db.pragma('cache_size = 10000'); // 10MB cache
    this.db.pragma('temp_store = MEMORY'); // Temp tables in memory
  }

  async initialize(): Promise<void> {
    try {
      logComponent('SQLITE_STORAGE', '✅ Connected to SQLite database');

      // Create tables if they don't exist
      this.createTables();

      this.isConnected = true;
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `❌ Failed to initialize SQLite: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  private createTables(): void {
    try {
      // Create load_test_runs table
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS load_test_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          test_id TEXT UNIQUE NOT NULL,
          started_at TEXT NOT NULL,
          ended_at TEXT,
          duration_seconds INTEGER,
          target_transfers INTEGER NOT NULL,
          total_transfers INTEGER NOT NULL DEFAULT 0,
          successful_transfers INTEGER NOT NULL DEFAULT 0,
          failed_transfers INTEGER NOT NULL DEFAULT 0,
          success_rate REAL NOT NULL DEFAULT 0,
          transfers_per_second REAL NOT NULL DEFAULT 0,
          avg_latency_ms REAL NOT NULL DEFAULT 0,
          p50_latency_ms REAL,
          p95_latency_ms REAL,
          p99_latency_ms REAL,
          max_latency_ms REAL,
          concurrency INTEGER NOT NULL,
          batch_size INTEGER NOT NULL,
          config TEXT,
          metadata TEXT,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_started_at ON load_test_runs(started_at);
        CREATE INDEX IF NOT EXISTS idx_test_id ON load_test_runs(test_id);
      `);

      // Create transfer_logs table (even though disabled, keep schema for future)
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS transfer_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          test_id TEXT NOT NULL,
          transfer_id TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('queued', 'processing', 'sent', 'confirmed', 'failed')),
          receiver_id TEXT NOT NULL,
          amount TEXT NOT NULL,
          transaction_hash TEXT,
          error TEXT,
          queued_at TEXT NOT NULL,
          processing_at TEXT,
          completed_at TEXT,
          latency_ms INTEGER,
          retries INTEGER DEFAULT 0,
          created_at TEXT DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (test_id) REFERENCES load_test_runs(test_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_test_id_logs ON transfer_logs(test_id);
        CREATE INDEX IF NOT EXISTS idx_transfer_id ON transfer_logs(transfer_id);
        CREATE INDEX IF NOT EXISTS idx_status ON transfer_logs(status);
        CREATE INDEX IF NOT EXISTS idx_completed_at ON transfer_logs(completed_at);
      `);

      // Create metrics_timeline table for time-series data
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS metrics_timeline (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          test_id TEXT NOT NULL,
          timestamp TEXT NOT NULL,
          transfers_completed INTEGER NOT NULL DEFAULT 0,
          throughput REAL NOT NULL DEFAULT 0,
          avg_latency_ms REAL NOT NULL DEFAULT 0,
          success_rate REAL NOT NULL DEFAULT 0,
          queue_size INTEGER NOT NULL DEFAULT 0,
          FOREIGN KEY (test_id) REFERENCES load_test_runs(test_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_test_id_timestamp ON metrics_timeline(test_id, timestamp);
      `);

      logComponent('SQLITE_STORAGE', '✅ Database tables created/verified');
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `❌ Failed to create tables: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  // Load Test Run operations
  async createLoadTestRun(run: LoadTestRun): Promise<string> {
    try {
      const stmt = this.db.prepare(`
        INSERT INTO load_test_runs
        (test_id, started_at, target_transfers, concurrency, batch_size, config, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      stmt.run(
        run.test_id,
        run.started_at.toISOString(),
        run.target_transfers,
        run.concurrency,
        run.batch_size,
        run.config ? JSON.stringify(run.config) : null,
        run.metadata ? JSON.stringify(run.metadata) : null
      );

      logComponent('SQLITE_STORAGE', `Created load test run: ${run.test_id}`);
      return run.test_id;
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `Failed to create load test run: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  async updateLoadTestRun(testId: string, updates: Partial<LoadTestRun>): Promise<void> {
    try {
      const fields: string[] = [];
      const values: any[] = [];

      if (updates.ended_at !== undefined) {
        fields.push('ended_at = ?');
        values.push(updates.ended_at.toISOString());
      }
      if (updates.duration_seconds !== undefined) {
        fields.push('duration_seconds = ?');
        values.push(updates.duration_seconds);
      }
      if (updates.total_transfers !== undefined) {
        fields.push('total_transfers = ?');
        values.push(updates.total_transfers);
      }
      if (updates.successful_transfers !== undefined) {
        fields.push('successful_transfers = ?');
        values.push(updates.successful_transfers);
      }
      if (updates.failed_transfers !== undefined) {
        fields.push('failed_transfers = ?');
        values.push(updates.failed_transfers);
      }
      if (updates.success_rate !== undefined) {
        fields.push('success_rate = ?');
        values.push(updates.success_rate);
      }
      if (updates.transfers_per_second !== undefined) {
        fields.push('transfers_per_second = ?');
        values.push(updates.transfers_per_second);
      }
      if (updates.avg_latency_ms !== undefined) {
        fields.push('avg_latency_ms = ?');
        values.push(updates.avg_latency_ms);
      }
      if (updates.p50_latency_ms !== undefined) {
        fields.push('p50_latency_ms = ?');
        values.push(updates.p50_latency_ms);
      }
      if (updates.p95_latency_ms !== undefined) {
        fields.push('p95_latency_ms = ?');
        values.push(updates.p95_latency_ms);
      }
      if (updates.p99_latency_ms !== undefined) {
        fields.push('p99_latency_ms = ?');
        values.push(updates.p99_latency_ms);
      }
      if (updates.max_latency_ms !== undefined) {
        fields.push('max_latency_ms = ?');
        values.push(updates.max_latency_ms);
      }

      if (fields.length === 0) return;

      values.push(testId);

      const stmt = this.db.prepare(
        `UPDATE load_test_runs SET ${fields.join(', ')} WHERE test_id = ?`
      );

      stmt.run(...values);
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `Failed to update load test run: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  async getLoadTestRun(testId: string): Promise<LoadTestRun | null> {
    try {
      const stmt = this.db.prepare('SELECT * FROM load_test_runs WHERE test_id = ?');
      const row = stmt.get(testId) as any;

      if (!row) return null;

      return this.parseLoadTestRun(row);
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `Failed to get load test run: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  async getLoadTestRuns(limit: number = 50): Promise<LoadTestRun[]> {
    try {
      const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
      const stmt = this.db.prepare(`SELECT * FROM load_test_runs ORDER BY started_at DESC LIMIT ${safeLimit}`);
      const rows = stmt.all() as any[];

      return rows.map(row => this.parseLoadTestRun(row));
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `Failed to get load test runs: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  private parseLoadTestRun(row: any): LoadTestRun {
    return {
      ...row,
      started_at: new Date(row.started_at),
      ended_at: row.ended_at ? new Date(row.ended_at) : undefined,
      config: row.config ? JSON.parse(row.config) : undefined,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
    };
  }

  // Transfer Log operations (disabled but keeping interface)
  async createTransferLog(log: TransferLog): Promise<void> {
    // DISABLED - individual transfer logs not saved to reduce I/O
    return;
  }

  async updateTransferLog(transferId: string, updates: Partial<TransferLog>): Promise<void> {
    // DISABLED - individual transfer logs not saved to reduce I/O
    return;
  }

  async getTransferLogs(testId: string, limit: number = 1000): Promise<TransferLog[]> {
    // Return empty array since individual logs are disabled
    return [];
  }

  // Metrics Timeline operations
  async saveMetricsSnapshot(
    testId: string,
    timestamp: Date,
    metrics: {
      transfers_completed: number;
      throughput: number;
      avg_latency_ms: number;
      success_rate: number;
      queue_size: number;
    }
  ): Promise<void> {
    try {
      const stmt = this.db.prepare(`
        INSERT INTO metrics_timeline
        (test_id, timestamp, transfers_completed, throughput, avg_latency_ms, success_rate, queue_size)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      stmt.run(
        testId,
        timestamp.toISOString(),
        metrics.transfers_completed,
        metrics.throughput,
        metrics.avg_latency_ms,
        metrics.success_rate,
        metrics.queue_size
      );
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `Failed to save metrics snapshot: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  async getMetricsTimeline(testId: string): Promise<any[]> {
    try {
      const stmt = this.db.prepare('SELECT * FROM metrics_timeline WHERE test_id = ? ORDER BY timestamp ASC');
      const rows = stmt.all(testId) as any[];

      return rows.map(row => ({
        ...row,
        timestamp: new Date(row.timestamp).toISOString(),
      }));
    } catch (error: any) {
      logComponent('SQLITE_STORAGE', `Failed to get metrics timeline: ${error.message}`, { error: error.message }, 'error');
      throw error;
    }
  }

  async close(): Promise<void> {
    this.db.close();
    logComponent('SQLITE_STORAGE', 'SQLite connection closed');
  }
}
