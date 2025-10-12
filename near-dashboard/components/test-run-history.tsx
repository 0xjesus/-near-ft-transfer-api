"use client";

import { useState, useEffect } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiClient } from "@/lib/api-client";
import { formatDistanceToNow } from "date-fns";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from "recharts";
import {
  CheckCircle2,
  Clock,
  Activity,
  ChevronDown,
  ChevronUp,
  TrendingUp
} from "lucide-react";

interface TestRun {
  id: number;
  test_id: string;
  started_at: string;
  ended_at?: string;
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
}

interface MetricTimeline {
  id: number;
  test_id: string;
  timestamp: string;
  transfers_completed: number;
  throughput: number;
  avg_latency_ms: number;
  success_rate: number;
  queue_size: number;
}

interface TransferLog {
  id: number;
  test_id: string;
  transfer_id: string;
  status: string;
  receiver_id: string;
  amount: string;
  transaction_hash?: string;
  error?: string;
  queued_at: string;
  processing_at?: string;
  completed_at?: string;
  latency_ms?: number;
  retries: number;
}

interface TestRunDetails {
  run: TestRun;
  logs: TransferLog[];
  timeline: MetricTimeline[];
}

export function TestRunHistory() {
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [selectedRun, setSelectedRun] = useState<string | null>(null);
  const [runDetails, setRunDetails] = useState<TestRunDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailsLoading, setDetailsLoading] = useState(false);

  useEffect(() => {
    loadRuns();
    const interval = setInterval(loadRuns, 30000); // Refresh every 30s (reduced to avoid MySQL load)
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (selectedRun) {
      loadRunDetails(selectedRun);
    }
  }, [selectedRun]);

  const loadRuns = async () => {
    try {
      const data = await apiClient.getTestRuns();
      // Parse numeric fields from SQLite/MySQL (they may come as strings)
      const rawRuns = (data.runs as unknown as Record<string, unknown>[]) || [];
      const parsedRuns = rawRuns.map((run: Record<string, unknown>) => ({
        ...run,
        success_rate: parseFloat(String(run.success_rate || 0)),
        transfers_per_second: parseFloat(String(run.transfers_per_second || 0)),
        avg_latency_ms: parseFloat(String(run.avg_latency_ms || 0)),
        p50_latency_ms: run.p50_latency_ms ? parseFloat(String(run.p50_latency_ms)) : undefined,
        p95_latency_ms: run.p95_latency_ms ? parseFloat(String(run.p95_latency_ms)) : undefined,
        p99_latency_ms: run.p99_latency_ms ? parseFloat(String(run.p99_latency_ms)) : undefined,
        max_latency_ms: run.max_latency_ms ? parseFloat(String(run.max_latency_ms)) : undefined,
      }));
      setRuns(parsedRuns as TestRun[]);
    } catch (error) {
      console.error("Failed to load test runs:", error);
    } finally {
      setLoading(false);
    }
  };

  const loadRunDetails = async (testId: string) => {
    setDetailsLoading(true);
    try {
      const data = await apiClient.getTestRunDetails(testId);
      const rawDetails = data as unknown as Record<string, unknown>;
      const rawRun = rawDetails.run as Record<string, unknown>;
      const rawTimeline = (rawDetails.timeline as Record<string, unknown>[]) || [];

      // Parse numeric fields from SQLite/MySQL
      const parsedDetails: TestRunDetails = {
        run: {
          ...rawRun,
          success_rate: parseFloat(String(rawRun.success_rate || 0)),
          transfers_per_second: parseFloat(String(rawRun.transfers_per_second || 0)),
          avg_latency_ms: parseFloat(String(rawRun.avg_latency_ms || 0)),
          p50_latency_ms: rawRun.p50_latency_ms ? parseFloat(String(rawRun.p50_latency_ms)) : undefined,
          p95_latency_ms: rawRun.p95_latency_ms ? parseFloat(String(rawRun.p95_latency_ms)) : undefined,
          p99_latency_ms: rawRun.p99_latency_ms ? parseFloat(String(rawRun.p99_latency_ms)) : undefined,
          max_latency_ms: rawRun.max_latency_ms ? parseFloat(String(rawRun.max_latency_ms)) : undefined,
        } as TestRun,
        logs: (rawDetails.logs as TransferLog[]) || [],
        timeline: rawTimeline.map((t: Record<string, unknown>) => ({
          ...t,
          throughput: parseFloat(String(t.throughput || 0)),
          avg_latency_ms: parseFloat(String(t.avg_latency_ms || 0)),
          success_rate: parseFloat(String(t.success_rate || 0)),
        })) as MetricTimeline[],
      };

      setRunDetails(parsedDetails);
    } catch (error) {
      console.error("Failed to load run details:", error);
    } finally {
      setDetailsLoading(false);
    }
  };

  const formatDuration = (seconds?: number) => {
    if (!seconds) return "N/A";
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  };

  const getSuccessRateColor = (rate: number) => {
    if (rate >= 95) return "text-green-600";
    if (rate >= 80) return "text-yellow-600";
    if (rate >= 50) return "text-orange-600";
    return "text-red-600";
  };

  if (loading) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Load Test History</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-center py-8">
            <Activity className="h-8 w-8 animate-spin text-blue-500" />
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Load Test History ({runs.length} runs)</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            {runs.length === 0 ? (
              <div className="text-center py-8 text-gray-500">
                No test runs yet. Start a load test to see results here.
              </div>
            ) : (
              runs.map((run) => (
                <div
                  key={run.test_id}
                  className={`p-4 rounded-lg border cursor-pointer transition-colors ${
                    selectedRun === run.test_id
                      ? "bg-blue-50 border-blue-500"
                      : "hover:bg-gray-50 border-gray-200"
                  }`}
                  onClick={() =>
                    setSelectedRun(selectedRun === run.test_id ? null : run.test_id)
                  }
                >
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-2">
                        <h3 className="font-mono text-sm text-gray-600">
                          {run.test_id}
                        </h3>
                        {run.ended_at ? (
                          <span className="text-xs text-gray-500 flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" />
                            Completed
                          </span>
                        ) : (
                          <span className="text-xs text-blue-500 flex items-center gap-1">
                            <Activity className="h-3 w-3 animate-spin" />
                            Running
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-4 text-sm">
                        <div>
                          <p className="text-gray-500 text-xs">Started</p>
                          <p className="font-medium">
                            {formatDistanceToNow(new Date(run.started_at), {
                              addSuffix: true,
                            })}
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500 text-xs">Duration</p>
                          <p className="font-medium flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {formatDuration(run.duration_seconds)}
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500 text-xs">Success Rate</p>
                          <p className={`font-bold ${getSuccessRateColor(run.success_rate)}`}>
                            {run.success_rate.toFixed(1)}%
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500 text-xs">Transfers</p>
                          <p className="font-medium">
                            {run.successful_transfers.toLocaleString()} / {run.total_transfers.toLocaleString()}
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500 text-xs">Throughput</p>
                          <p className="font-medium flex items-center gap-1">
                            <TrendingUp className="h-3 w-3" />
                            {run.transfers_per_second.toFixed(1)} tx/s
                          </p>
                        </div>

                        <div>
                          <p className="text-gray-500 text-xs">Avg Latency</p>
                          <p className="font-medium">
                            {run.avg_latency_ms.toFixed(0)}ms
                          </p>
                        </div>
                      </div>
                    </div>

                    <div>
                      {selectedRun === run.test_id ? (
                        <ChevronUp className="h-5 w-5 text-gray-400" />
                      ) : (
                        <ChevronDown className="h-5 w-5 text-gray-400" />
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      {selectedRun && runDetails && (
        <Card>
          <CardHeader>
            <CardTitle>Run Details: {selectedRun}</CardTitle>
          </CardHeader>
          <CardContent>
            {detailsLoading ? (
              <div className="flex items-center justify-center py-8">
                <Activity className="h-8 w-8 animate-spin text-blue-500" />
              </div>
            ) : (
              <div className="space-y-6">
                {/* Latency Statistics */}
                <div>
                  <h4 className="font-semibold mb-3">Latency Distribution</h4>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
                    <div className="p-3 bg-gray-50 rounded-lg">
                      <p className="text-xs text-gray-500">Average</p>
                      <p className="text-lg font-bold">{runDetails.run.avg_latency_ms.toFixed(0)}ms</p>
                    </div>
                    <div className="p-3 bg-blue-50 rounded-lg">
                      <p className="text-xs text-gray-500">p50 (Median)</p>
                      <p className="text-lg font-bold">{runDetails.run.p50_latency_ms?.toFixed(0) || 'N/A'}ms</p>
                    </div>
                    <div className="p-3 bg-yellow-50 rounded-lg">
                      <p className="text-xs text-gray-500">p95</p>
                      <p className="text-lg font-bold">{runDetails.run.p95_latency_ms?.toFixed(0) || 'N/A'}ms</p>
                    </div>
                    <div className="p-3 bg-orange-50 rounded-lg">
                      <p className="text-xs text-gray-500">p99</p>
                      <p className="text-lg font-bold">{runDetails.run.p99_latency_ms?.toFixed(0) || 'N/A'}ms</p>
                    </div>
                    <div className="p-3 bg-red-50 rounded-lg">
                      <p className="text-xs text-gray-500">Max</p>
                      <p className="text-lg font-bold">{runDetails.run.max_latency_ms?.toFixed(0) || 'N/A'}ms</p>
                    </div>
                  </div>
                </div>

                {/* Timeline Charts */}
                {runDetails.timeline && runDetails.timeline.length > 0 && (
                  <>
                    <div>
                      <h4 className="font-semibold mb-3">Throughput Over Time</h4>
                      <ResponsiveContainer width="100%" height={250}>
                        <LineChart data={runDetails.timeline}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="timestamp"
                            tickFormatter={(time) => new Date(time).toLocaleTimeString()}
                          />
                          <YAxis label={{ value: 'tx/s', angle: -90, position: 'insideLeft' }} />
                          <Tooltip
                            labelFormatter={(time) => new Date(time).toLocaleString()}
                          />
                          <Legend />
                          <Line
                            type="monotone"
                            dataKey="throughput"
                            stroke="#3b82f6"
                            name="Throughput (tx/s)"
                            strokeWidth={2}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>

                    <div>
                      <h4 className="font-semibold mb-3">Success Rate Over Time</h4>
                      <ResponsiveContainer width="100%" height={250}>
                        <LineChart data={runDetails.timeline}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="timestamp"
                            tickFormatter={(time) => new Date(time).toLocaleTimeString()}
                          />
                          <YAxis label={{ value: 'Success Rate (%)', angle: -90, position: 'insideLeft' }} />
                          <Tooltip
                            labelFormatter={(time) => new Date(time).toLocaleString()}
                          />
                          <Legend />
                          <Line
                            type="monotone"
                            dataKey="success_rate"
                            stroke="#10b981"
                            name="Success Rate (%)"
                            strokeWidth={2}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>

                    <div>
                      <h4 className="font-semibold mb-3">Average Latency Over Time</h4>
                      <ResponsiveContainer width="100%" height={250}>
                        <LineChart data={runDetails.timeline}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="timestamp"
                            tickFormatter={(time) => new Date(time).toLocaleTimeString()}
                          />
                          <YAxis label={{ value: 'Latency (ms)', angle: -90, position: 'insideLeft' }} />
                          <Tooltip
                            labelFormatter={(time) => new Date(time).toLocaleString()}
                          />
                          <Legend />
                          <Line
                            type="monotone"
                            dataKey="avg_latency_ms"
                            stroke="#f59e0b"
                            name="Avg Latency (ms)"
                            strokeWidth={2}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>

                    <div>
                      <h4 className="font-semibold mb-3">Queue Size Over Time</h4>
                      <ResponsiveContainer width="100%" height={250}>
                        <LineChart data={runDetails.timeline}>
                          <CartesianGrid strokeDasharray="3 3" />
                          <XAxis
                            dataKey="timestamp"
                            tickFormatter={(time) => new Date(time).toLocaleTimeString()}
                          />
                          <YAxis label={{ value: 'Queue Size', angle: -90, position: 'insideLeft' }} />
                          <Tooltip
                            labelFormatter={(time) => new Date(time).toLocaleString()}
                          />
                          <Legend />
                          <Line
                            type="monotone"
                            dataKey="queue_size"
                            stroke="#8b5cf6"
                            name="Queue Size"
                            strokeWidth={2}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  </>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
