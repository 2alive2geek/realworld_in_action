import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { PubSub, Message } from '@google-cloud/pubsub';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
const PORT = parseInt(process.env.PORT || '8080', 10);
const PROJECT_ID = process.env.GOOGLE_CLOUD_PROJECT;
const SUBSCRIPTION_NAME =
  process.env.PUBSUB_SUBSCRIPTION_REVIEW_PROCESSED || 'review-processed-notifications-sub';

// ---------------------------------------------------------------------------
// In-memory client registry
// Maps sessionId → WebSocket connection.
// The sessionId is sent by the client as a query parameter: ws://.../ws?sessionId=<uuid>
// ---------------------------------------------------------------------------
const clients = new Map<string, WebSocket>();

// ---------------------------------------------------------------------------
// HTTP + WebSocket server
// ---------------------------------------------------------------------------
const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ status: 'notification-service running', connections: clients.size }));
});

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws: WebSocket, req) => {
  const url = new URL(req.url ?? '', `http://localhost`);
  const sessionId = url.searchParams.get('sessionId');

  if (!sessionId) {
    ws.close(1008, 'Missing sessionId query parameter');
    return;
  }

  console.log(`[WS] Client connected — sessionId: ${sessionId}`);
  clients.set(sessionId, ws);

  ws.on('close', () => {
    console.log(`[WS] Client disconnected — sessionId: ${sessionId}`);
    clients.delete(sessionId);
  });

  ws.on('error', (err) => {
    console.error(`[WS] Error for sessionId ${sessionId}:`, err.message);
    clients.delete(sessionId);
  });

  // Acknowledge the connection
  ws.send(JSON.stringify({ type: 'connected', sessionId }));
});

// ---------------------------------------------------------------------------
// Pub/Sub subscriber — listens for review-processed events
// ---------------------------------------------------------------------------
interface ReviewProcessedPayload {
  reviewId: string;
  articleSlug: string;
  authorId: number | null;
  sentimentScore: number;
  sentimentLabel: 'positive' | 'neutral' | 'negative';
  processedAt: string;
  // Optional: the client that submitted the review
  sessionId?: string;
}

function startPubSubSubscriber(): void {
  const pubsub = new PubSub({ projectId: PROJECT_ID });
  const subscription = pubsub.subscription(SUBSCRIPTION_NAME);

  subscription.on('message', (message: Message) => {
    let payload: ReviewProcessedPayload;
    try {
      payload = JSON.parse(message.data.toString('utf8')) as ReviewProcessedPayload;
    } catch (err) {
      console.error('[PubSub] Failed to parse review-processed message:', err);
      message.ack(); // ack bad messages to avoid redelivery loops
      return;
    }

    message.ack();
    console.log(`[PubSub] review-processed received — reviewId: ${payload.reviewId}`);

    const notification = JSON.stringify({
      type: 'review-processed',
      reviewId: payload.reviewId,
      articleSlug: payload.articleSlug,
      sentimentScore: payload.sentimentScore,
      sentimentLabel: payload.sentimentLabel,
      processedAt: payload.processedAt,
    });

    // If payload carries the sessionId of the submitter, push only to that client.
    // Otherwise broadcast to all connected clients (useful for testing).
    if (payload.sessionId) {
      const ws = clients.get(payload.sessionId);
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(notification);
      }
    } else {
      // Broadcast to all open connections
      for (const [, ws] of clients) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(notification);
        }
      }
    }
  });

  subscription.on('error', (err) => {
    console.error('[PubSub] Subscription error:', err.message);
    // The client library retries automatically — no need to crash
  });

  console.log(`[PubSub] Listening on subscription: ${SUBSCRIPTION_NAME}`);
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
server.listen(PORT, () => {
  console.log(`[Server] Notification Service started on port ${PORT}`);
  startPubSubSubscriber();
});
