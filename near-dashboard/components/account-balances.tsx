'use client';

import { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Wallet, RefreshCw } from 'lucide-react';
import { motion } from 'framer-motion';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

const SENDER_ACCOUNT = 'clauder.testnet';
const RECEIVER_ACCOUNT = 'nearquantum.testnet';

interface BalanceData {
  balance: string;
  loading: boolean;
  error?: string;
}

export function AccountBalances() {
  const [senderBalance, setSenderBalance] = useState<BalanceData>({
    balance: '0',
    loading: true,
  });
  const [receiverBalance, setReceiverBalance] = useState<BalanceData>({
    balance: '0',
    loading: true,
  });

  const fetchBalances = async () => {
    setSenderBalance((prev) => ({ ...prev, loading: true, error: undefined }));
    setReceiverBalance((prev) => ({ ...prev, loading: true, error: undefined }));

    try {
      const [senderData, receiverData] = await Promise.all([
        apiClient.getBalance(SENDER_ACCOUNT),
        apiClient.getBalance(RECEIVER_ACCOUNT),
      ]);

      setSenderBalance({
        balance: senderData.balance,
        loading: false,
      });

      setReceiverBalance({
        balance: receiverData.balance,
        loading: false,
      });
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Failed to fetch balance';
      setSenderBalance((prev) => ({
        ...prev,
        loading: false,
        error: errorMsg,
      }));
      setReceiverBalance((prev) => ({
        ...prev,
        loading: false,
        error: errorMsg,
      }));
    }
  };

  useEffect(() => {
    // Initial load only - no auto-refresh to avoid RPC rate limiting during load tests
    fetchBalances();
  }, []);

  const formatBalance = (balance: string): string => {
    try {
      const num = BigInt(balance);
      const divisor = BigInt('1000000000000000000000000'); // 24 decimals for FT tokens
      const whole = num / divisor;
      const remainder = num % divisor;
      const decimal = remainder.toString().padStart(24, '0').slice(0, 5);
      return `${whole.toLocaleString()}.${decimal}`;
    } catch {
      return '0.00000';
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.1 }}
    >
      <Card className="glass-card glass-card-hover border-2 border-primary/30">
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-2xl gradient-text flex items-center gap-2">
                <Wallet className="h-6 w-6" />
                Account Balances
              </CardTitle>
              <CardDescription className="text-base mt-2 text-muted-foreground">
                Monitor FT token balances for sender and receiver accounts
              </CardDescription>
            </div>
            <Button
              variant="default"
              size="default"
              onClick={fetchBalances}
              disabled={senderBalance.loading || receiverBalance.loading}
              className="bg-primary hover:bg-primary/90 font-semibold"
            >
              <RefreshCw
                className={`h-4 w-4 mr-2 ${
                  senderBalance.loading || receiverBalance.loading ? 'animate-spin' : ''
                }`}
              />
              {senderBalance.loading || receiverBalance.loading ? 'UPDATING...' : 'UPDATE BALANCE'}
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Sender Balance */}
            <div className="glass-card p-6 space-y-3">
              <div className="flex items-center justify-between">
                <Badge variant="outline" className="bg-blue-500/20 text-blue-400 border-blue-500/30">
                  Sender
                </Badge>
                {senderBalance.loading && (
                  <span className="text-xs text-muted-foreground animate-pulse">Loading...</span>
                )}
              </div>
              <div>
                <p className="text-sm text-muted-foreground mb-1">{SENDER_ACCOUNT}</p>
                {senderBalance.error ? (
                  <p className="text-lg font-bold text-red-400">{senderBalance.error}</p>
                ) : (
                  <p className="text-3xl font-bold text-foreground">
                    {formatBalance(senderBalance.balance)}
                    <span className="text-sm text-muted-foreground ml-2">tokens</span>
                  </p>
                )}
              </div>
            </div>

            {/* Receiver Balance */}
            <div className="glass-card p-6 space-y-3">
              <div className="flex items-center justify-between">
                <Badge variant="outline" className="bg-green-500/20 text-green-400 border-green-500/30">
                  Receiver
                </Badge>
                {receiverBalance.loading && (
                  <span className="text-xs text-muted-foreground animate-pulse">Loading...</span>
                )}
              </div>
              <div>
                <p className="text-sm text-muted-foreground mb-1">{RECEIVER_ACCOUNT}</p>
                {receiverBalance.error ? (
                  <p className="text-lg font-bold text-red-400">{receiverBalance.error}</p>
                ) : (
                  <p className="text-3xl font-bold text-foreground">
                    {formatBalance(receiverBalance.balance)}
                    <span className="text-sm text-muted-foreground ml-2">tokens</span>
                  </p>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}
