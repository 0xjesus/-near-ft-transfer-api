'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useEventStream } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { Terminal, Zap, ExternalLink, ChevronsDown } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  success: 'text-green-400',
  error: 'text-red-400',
  warning: 'text-yellow-300',
  info: 'text-primary',
};

function getStatusTone(status: number): keyof typeof STATUS_COLORS {
  if (status >= 200 && status < 300) return 'success';
  if (status >= 400 && status < 500) return 'warning';
  if (status >= 500) return 'error';
  return 'info';
}

function getLevelTone(level?: string): keyof typeof STATUS_COLORS {
  switch (level) {
    case 'error':
      return 'error';
    case 'warn':
      return 'warning';
    case 'info':
    default:
      return 'info';
  }
}

const NEAR_EXPLORER_URL = 'https://testnet.nearblocks.io';

function makeLinksClickable(text: string): React.ReactNode {
  // Match transaction hashes (base58 encoded, typically 44 characters)
  const txHashRegex = /\b([A-Za-z0-9]{43,44})\b/g;
  // Match account IDs
  const accountRegex = /\b([a-z0-9_-]{2,64}\.testnet|[a-z0-9_-]{2,64}\.near)\b/g;

  // First process transaction hashes
  const processedText = text.replace(txHashRegex, (hash) => {
    return `TX:${hash}`;
  });

  // Then process account IDs
  const finalText = processedText.replace(accountRegex, (accountId) => {
    return `ACCOUNT:${accountId}`;
  });

  // Now split and create links
  const tokens = finalText.split(/(TX:[A-Za-z0-9]{43,44}|ACCOUNT:[a-z0-9_.-]+)/);

  return tokens.map((token, i) => {
    if (token.startsWith('TX:')) {
      const hash = token.substring(3);
      return (
        <a
          key={i}
          href={`${NEAR_EXPLORER_URL}/txns/${hash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-400 hover:text-blue-300 underline inline-flex items-center gap-1"
        >
          {hash}
          <ExternalLink className="h-3 w-3" />
        </a>
      );
    } else if (token.startsWith('ACCOUNT:')) {
      const accountId = token.substring(8);
      return (
        <a
          key={i}
          href={`${NEAR_EXPLORER_URL}/address/${accountId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-cyan-400 hover:text-cyan-300 underline inline-flex items-center gap-1"
        >
          {accountId}
          <ExternalLink className="h-3 w-3" />
        </a>
      );
    }
    return <span key={i}>{token}</span>;
  });
}

export function EndpointConsole() {
  const { events, isLoading, error } = useEventStream(1000, 1000);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filter, setFilter] = useState<'all' | 'success' | 'error'>('all');
  const prevEventsLengthRef = useRef(0);

  useEffect(() => {
    if (!viewportRef.current || !autoScroll) return;

    // Only scroll if new events were added
    if (events.length > prevEventsLengthRef.current) {
      viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
      prevEventsLengthRef.current = events.length;
    }
  }, [events, autoScroll]);

  const scrollToBottom = () => {
    if (!viewportRef.current) return;
    viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
  };

  const formattedEvents = useMemo(() => {
    let filtered = events.slice();

    // Apply filter
    if (filter === 'success') {
      filtered = filtered.filter(e => {
        const status = typeof e.status === 'number' ? e.status : 0;
        return status >= 200 && status < 300;
      });
    } else if (filter === 'error') {
      filtered = filtered.filter(e => {
        const status = typeof e.status === 'number' ? e.status : 0;
        return status >= 400 || e.level === 'error';
      });
    }

    return filtered
      .sort((a, b) => a.timestamp - b.timestamp)
      .map((event) => {
        const datetime = new Date(event.timestamp);
        const time = datetime.toLocaleTimeString();
        const tone =
          typeof event.status === 'number'
            ? getStatusTone(event.status)
            : getLevelTone(event.level);

        const label = event.method && event.path
          ? `${event.method.toUpperCase()} ${event.path}`
          : event.component
            ? `[${event.component}]`
            : event.category || 'event';

        const statusLabel =
          typeof event.status === 'number'
            ? `${event.status}`
            : (event.level ?? '').toUpperCase() || 'INFO';

        const message = event.message ?? '';

        return {
          id: event.id,
          time,
          label,
          tone,
          statusLabel,
          message,
          metadata: event.metadata,
        };
      });
  }, [events, filter]);

  return (
    <Card className="glass-card glass-card-hover border border-primary/30">
      <CardHeader className="flex flex-col gap-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="h-5 w-5 text-primary" />
            <CardTitle className="gradient-text">Live Service Console</CardTitle>
          </div>
          <Badge variant="outline" className="bg-muted/40 text-muted-foreground w-fit">
            <Zap className="h-4 w-4 mr-1" />
            Live feed · {formattedEvents.length.toString().padStart(3, '0')} entries
          </Badge>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-1">
            <Button
              size="sm"
              variant={filter === 'all' ? 'default' : 'outline'}
              onClick={() => setFilter('all')}
              className="h-7 text-xs"
            >
              All
            </Button>
            <Button
              size="sm"
              variant={filter === 'success' ? 'default' : 'outline'}
              onClick={() => setFilter('success')}
              className="h-7 text-xs"
            >
              Success
            </Button>
            <Button
              size="sm"
              variant={filter === 'error' ? 'default' : 'outline'}
              onClick={() => setFilter('error')}
              className="h-7 text-xs"
            >
              Errors
            </Button>
          </div>

          <div className="flex gap-1 ml-auto">
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAutoScroll(!autoScroll)}
              className="h-7 text-xs"
            >
              {autoScroll ? 'Auto-scroll: ON' : 'Auto-scroll: OFF'}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={scrollToBottom}
              className="h-7 text-xs"
            >
              <ChevronsDown className="h-3 w-3" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="rounded-lg border border-white/10 bg-black/40 font-mono text-xs">
          <div
            ref={viewportRef}
            className="max-h-[600px] overflow-y-auto p-3 space-y-1 scroll-smooth"
          >
            {formattedEvents.length === 0 && (
              <div className="text-muted-foreground">
                {filter !== 'all' ? `No ${filter} events found` : 'Waiting for activity…'}
              </div>
            )}
            {formattedEvents.map((event) => (
              <div key={event.id} className="whitespace-pre-wrap leading-relaxed">
                <span className="text-muted-foreground mr-2">{event.time}</span>
                <span className="text-primary mr-2">{event.label}</span>
                <span
                  className={cn(
                    'mr-2 font-semibold',
                    STATUS_COLORS[event.tone]
                  )}
                >
                  {event.statusLabel}
                </span>
                {event.message && (
                  <span className="text-foreground mr-2">
                    {makeLinksClickable(event.message)}
                  </span>
                )}
                {event.metadata && (
                  <span className="text-muted-foreground">
                    {makeLinksClickable(JSON.stringify(event.metadata))}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>{isLoading ? 'Loading activity…' : 'Live updates every second · Click transaction hashes and account IDs to view on explorer'}</span>
          {error && <span className="text-red-400">Error: {error}</span>}
        </div>
      </CardContent>
    </Card>
  );
}
