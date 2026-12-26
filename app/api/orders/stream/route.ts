import { NextRequest } from 'next/server';
import { registerSSEClient, SSEClient } from '@/lib/sse-broker';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const paramSlug = searchParams.get('slug')?.toLowerCase()?.trim();
  const rawSlug = paramSlug === 'all' || !paramSlug ? '' : paramSlug;
  const rawOrderNumber = searchParams.get('orderNumber')?.trim();

  let unregister: (() => void) | null = null;
  let keepAliveInterval: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (keepAliveInterval) {
      clearInterval(keepAliveInterval);
      keepAliveInterval = null;
    }
    if (unregister) {
      unregister();
      unregister = null;
    }
  };

  const clientId = `sse_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

  const stream = new ReadableStream({
    start(controller) {
      const client: SSEClient = {
        id: clientId,
        controller,
        slug: rawSlug,
        orderNumber: rawOrderNumber || undefined,
        connectedAt: Date.now(),
      };

      unregister = registerSSEClient(client);

      const encoder = new TextEncoder();
      const welcome = `data: ${JSON.stringify({ type: 'CONNECTED', clientId, timestamp: Date.now() })}\n\n`;
      controller.enqueue(encoder.encode(welcome));

      keepAliveInterval = setInterval(() => {
        if (closed) {
          cleanup();
          return;
        }
        try {
          controller.enqueue(encoder.encode(': keep-alive\n\n'));
        } catch {
          cleanup();
        }
      }, 15000);

      req.signal.addEventListener('abort', () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      });
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform, no-store',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
