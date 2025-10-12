'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Alert } from '@/components/ui/alert';
import { History, CheckCircle, XCircle, Clock } from 'lucide-react';
import { motion } from 'framer-motion';
import { apiClient } from '@/lib/api-client';

interface LoadTestResult {
  id: string;
  totalTransfers: number;
  successful: number;
  failed: number;
  avgResponseTime: number;
  throughput: number;
  startTime: string;
  endTime: string;
  duration: number;
  status: string;
  savedAt: string;
  config: {
    totalTransfers: number;
    concurrency: number;
    receiverId: string;
    amount: string;
  };
}

export function LoadTestHistory() {
  const [history, setHistory] = useState<LoadTestResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    loadHistory();
  }, []);

  const loadHistory = async () => {
    try {
      setIsLoading(true);
      const response = await apiClient.getLoadTestHistory(20);
      setHistory(response.history as unknown as LoadTestResult[]);
    } catch (error) {
      console.error('Failed to load history:', error);
    } finally {
      setIsLoading(false);
    }
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    return date.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const getSuccessRateBadge = (successful: number, total: number) => {
    const rate = (successful / total) * 100;
    if (rate >= 90) return <Badge className="bg-green-500">✓ {rate.toFixed(1)}%</Badge>;
    if (rate >= 50) return <Badge className="bg-yellow-500">⚠ {rate.toFixed(1)}%</Badge>;
    return <Badge className="bg-red-500">✗ {rate.toFixed(1)}%</Badge>;
  };

  const getThroughputBadge = (throughput: number) => {
    if (throughput >= 100) return <Badge className="bg-green-500">🚀 {throughput.toFixed(0)} TX/s</Badge>;
    if (throughput >= 50) return <Badge className="bg-yellow-500">⚡ {throughput.toFixed(0)} TX/s</Badge>;
    return <Badge className="bg-red-500">📉 {throughput.toFixed(0)} TX/s</Badge>;
  };

  const getDurationBadge = (duration: number) => {
    const minutes = Math.floor(duration / 60);
    const seconds = Math.floor(duration % 60);
    const timeStr = `${minutes}:${seconds.toString().padStart(2, '0')}`;

    if (duration <= 600) return <Badge className="bg-green-500">✓ {timeStr}</Badge>;
    return <Badge className="bg-red-500">⚠ {timeStr}</Badge>;
  };

  if (isLoading) {
    return (
      <Card className="glass-card">
        <CardContent className="p-8 text-center text-muted-foreground">
          Loading history...
        </CardContent>
      </Card>
    );
  }

  if (history.length === 0) {
    return (
      <Card className="glass-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <History className="h-6 w-6" />
            Load Test History
          </CardTitle>
          <CardDescription>No load tests have been run yet</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.3 }}
    >
      <Card className="glass-card border-2 border-primary/30">
        <CardHeader>
          <CardTitle className="text-2xl gradient-text flex items-center gap-2">
            <History className="h-7 w-7" />
            Load Test History
          </CardTitle>
          <CardDescription className="text-base">
            View and analyze previous load test runs
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {history.map((result, index) => (
            <motion.div
              key={result.id}
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.3, delay: index * 0.05 }}
            >
              <Alert className="bg-muted/50 border-primary/20">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex-1 space-y-2">
                    {/* Header Row */}
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-semibold text-foreground">
                          {formatDate(result.savedAt || result.startTime)}
                        </span>
                      </div>
                      <div className="flex gap-2">
                        {getDurationBadge(result.duration)}
                      </div>
                    </div>

                    {/* Metrics Row */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                      <div className="space-y-1">
                        <div className="text-xs text-muted-foreground">Success Rate</div>
                        {getSuccessRateBadge(result.successful, result.totalTransfers)}
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs text-muted-foreground">Throughput</div>
                        {getThroughputBadge(result.throughput)}
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs text-muted-foreground">Successful</div>
                        <div className="flex items-center gap-1">
                          <CheckCircle className="h-3 w-3 text-green-400" />
                          <span className="text-sm font-semibold text-foreground">
                            {result.successful.toLocaleString()}
                          </span>
                        </div>
                      </div>
                      <div className="space-y-1">
                        <div className="text-xs text-muted-foreground">Failed</div>
                        <div className="flex items-center gap-1">
                          <XCircle className="h-3 w-3 text-red-400" />
                          <span className="text-sm font-semibold text-foreground">
                            {result.failed.toLocaleString()}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Config Row */}
                    {result.config && (
                      <div className="text-xs text-muted-foreground pt-2 border-t border-primary/10">
                        Config: {result.config.totalTransfers.toLocaleString()} transfers @
                        concurrency {result.config.concurrency} → {result.config.receiverId}
                      </div>
                    )}
                  </div>
                </div>
              </Alert>
            </motion.div>
          ))}

          {/* Summary Stats */}
          {history.length > 0 && (
            <div className="mt-6 pt-4 border-t border-primary/20">
              <h3 className="text-sm font-semibold text-foreground mb-3">Summary Statistics</h3>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="glass-card p-3">
                  <div className="text-xs text-muted-foreground mb-1">Total Tests</div>
                  <div className="text-xl font-bold text-foreground">{history.length}</div>
                </div>
                <div className="glass-card p-3">
                  <div className="text-xs text-muted-foreground mb-1">Avg Success Rate</div>
                  <div className="text-xl font-bold text-green-400">
                    {(
                      history.reduce((sum, r) => sum + (r.successful / r.totalTransfers) * 100, 0) /
                      history.length
                    ).toFixed(1)}%
                  </div>
                </div>
                <div className="glass-card p-3">
                  <div className="text-xs text-muted-foreground mb-1">Avg Throughput</div>
                  <div className="text-xl font-bold text-primary">
                    {(
                      history.reduce((sum, r) => sum + r.throughput, 0) / history.length
                    ).toFixed(0)} TX/s
                  </div>
                </div>
                <div className="glass-card p-3">
                  <div className="text-xs text-muted-foreground mb-1">Best Throughput</div>
                  <div className="text-xl font-bold text-accent">
                    {Math.max(...history.map(r => r.throughput)).toFixed(0)} TX/s
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </motion.div>
  );
}
