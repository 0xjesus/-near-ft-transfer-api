'use client';

import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiClient } from '@/lib/api-client';
import { toast } from 'sonner';
import { Pause, Play, Trash2, Shield, UserPlus } from 'lucide-react';
import { motion } from 'framer-motion';

export function AdminControls() {
  const [isProcessing, setIsProcessing] = useState(false);
  const [accountToRegister, setAccountToRegister] = useState('');

  const handleStop = async () => {
    setIsProcessing(true);
    try {
      const response = await apiClient.stopProcessing();
      toast.success('Processing Stopped', {
        description: response.message,
      });
    } catch (error) {
      toast.error('Failed to stop processing', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleResume = async () => {
    setIsProcessing(true);
    try {
      const response = await apiClient.resumeProcessing();
      toast.success('Processing Resumed', {
        description: response.message,
      });
    } catch (error) {
      toast.error('Failed to resume processing', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleClear = async () => {
    if (!confirm('Are you sure you want to clear all cache and queued transfers? This cannot be undone.')) {
      return;
    }

    setIsProcessing(true);
    try {
      const response = await apiClient.clearCache();
      toast.success('Cache Cleared', {
        description: response.message,
      });
    } catch (error) {
      toast.error('Failed to clear cache', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRegisterAccount = async () => {
    if (!accountToRegister.trim()) {
      toast.error('Please enter an account ID');
      return;
    }

    setIsProcessing(true);
    try {
      await apiClient.registerAccount(accountToRegister.trim());
      toast.success('Account Registered', {
        description: `${accountToRegister} is now registered in the FT contract`,
      });
      setAccountToRegister('');
    } catch (error) {
      toast.error('Failed to register account', {
        description: error instanceof Error ? error.message : 'Unknown error',
      });
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.1 }}
    >
      <Card className="glass-card border-2 border-destructive/30">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-destructive" />
            <CardTitle className="text-xl">Admin Controls</CardTitle>
          </div>
          <CardDescription>
            Manage transfer processing and Redis cache
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Register Account Section */}
          <div className="p-4 rounded-lg bg-primary/5 border border-primary/20">
            <h3 className="text-sm font-semibold mb-2 flex items-center gap-2">
              <UserPlus className="h-4 w-4" />
              Register Account in FT Contract
            </h3>
            <p className="text-xs text-muted-foreground mb-3">
              Before an account can receive FT tokens, it must be registered in the contract.
            </p>
            <div className="flex gap-2">
              <Input
                type="text"
                placeholder="account.testnet"
                value={accountToRegister}
                onChange={(e) => setAccountToRegister(e.target.value)}
                disabled={isProcessing}
                className="flex-1"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    handleRegisterAccount();
                  }
                }}
              />
              <Button
                onClick={handleRegisterAccount}
                disabled={isProcessing || !accountToRegister.trim()}
                className="bg-primary hover:bg-primary/90"
              >
                <UserPlus className="h-4 w-4 mr-2" />
                Register
              </Button>
            </div>
          </div>

          {/* Control Buttons */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Button
              onClick={handleStop}
              disabled={isProcessing}
              variant="outline"
              className="h-12 border-orange-500/50 text-orange-500 hover:bg-orange-500/10"
            >
              <Pause className="h-5 w-5 mr-2" />
              Stop Processing
            </Button>

            <Button
              onClick={handleResume}
              disabled={isProcessing}
              variant="outline"
              className="h-12 border-green-500/50 text-green-500 hover:bg-green-500/10"
            >
              <Play className="h-5 w-5 mr-2" />
              Resume Processing
            </Button>

            <Button
              onClick={handleClear}
              disabled={isProcessing}
              variant="destructive"
              className="h-12"
            >
              <Trash2 className="h-5 w-5 mr-2" />
              Clear Cache & Queue
            </Button>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}
