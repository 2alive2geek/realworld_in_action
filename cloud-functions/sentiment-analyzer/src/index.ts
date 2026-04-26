import type { Request, Response } from 'express';
import { Firestore } from '@google-cloud/firestore';
import { PubSub } from '@google-cloud/pubsub';

const firestore = new Firestore();
const pubsub = new PubSub();

const REVIEWS_COLLECTION = 'reviews';
const TOPIC_REVIEW_PROCESSED = process.env.PUBSUB_TOPIC_REVIEW_PROCESSED || 'review-processed';

// ---------------------------------------------------------------------------
// Keyword-based sentiment analysis
// ---------------------------------------------------------------------------
const POSITIVE_KEYWORDS = [
  'great', 'excellent', 'amazing', 'awesome', 'fantastic', 'love', 'loved',
  'good', 'best', 'perfect', 'wonderful', 'brilliant', 'outstanding', 'superb',
  'happy', 'positive', 'recommend', 'enjoy', 'enjoyed', 'helpful',
];
const NEGATIVE_KEYWORDS = [
  'bad', 'terrible', 'awful', 'horrible', 'hate', 'hated', 'worst', 'poor',
  'disappointing', 'disappointed', 'mediocre', 'useless', 'boring', 'dull',
  'negative', 'waste', 'broken', 'fails', 'failed', 'wrong', 'problem',
];

interface SentimentResult {
  score: number;          // -1.0 to 1.0
  label: 'positive' | 'neutral' | 'negative';
}

function analyzeSentiment(text: string): SentimentResult {
  const words = text.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/);
  let pos = 0;
  let neg = 0;
  for (const word of words) {
    if (POSITIVE_KEYWORDS.includes(word)) pos++;
    if (NEGATIVE_KEYWORDS.includes(word)) neg++;
  }
  const total = pos + neg;
  if (total === 0) return { score: 0, label: 'neutral' };
  const score = parseFloat(((pos - neg) / total).toFixed(3));
  const label: SentimentResult['label'] = score > 0.1 ? 'positive' : score < -0.1 ? 'negative' : 'neutral';
  return { score, label };
}

// ---------------------------------------------------------------------------
// Cloud Function entry point (Pub/Sub trigger)
// ---------------------------------------------------------------------------
interface ReviewMessage {
  reviewId: string;
  body: string;
  articleSlug: string;
  authorId: number | null;
  submittedAt: string;
}

/**
 * sentimentAnalyzer — HTTP trigger (receives Pub/Sub push envelope)
 *
 * Using an HTTP trigger + a manually-created persistent push subscription means
 * messages accumulate in the subscription while the function is down and are
 * redelivered automatically when the function comes back up.
 *
 * Pub/Sub push envelope shape:
 *   { message: { data: <base64>, attributes: {} }, subscription: "..." }
 */
export async function sentimentAnalyzer(req: Request, res: Response): Promise<void> {
  // Validate Pub/Sub push envelope
  const envelope = req.body as { message?: { data: string; attributes?: Record<string, string> } };
  const pubsubMessage = envelope?.message;
  if (!pubsubMessage?.data) {
    console.error('[SentimentAnalyzer] Invalid push envelope:', req.body);
    // Return 200 to ACK and avoid retry loops for malformed messages
    res.status(200).send('Bad envelope — discarded');
    return;
  }

  let payload: ReviewMessage;
  try {
    const raw = Buffer.from(pubsubMessage.data, 'base64').toString('utf8');
    payload = JSON.parse(raw) as ReviewMessage;
  } catch (err) {
    console.error('[SentimentAnalyzer] Failed to parse Pub/Sub message:', err);
    res.status(200).send('Parse error — discarded');
    return;
  }

  const { reviewId } = payload;

  // --- Idempotence check: skip if already processed ---
  const docRef = firestore.collection(REVIEWS_COLLECTION).doc(reviewId);
  const existing = await docRef.get();
  if (existing.exists && existing.data()?.status === 'processed') {
    console.log(`[SentimentAnalyzer] Review ${reviewId} already processed — skipping.`);
    res.status(204).send();
    return;
  }

  console.log(`[SentimentAnalyzer] Processing review ${reviewId}`);

  const sentiment = analyzeSentiment(payload.body);
  const processedAt = new Date().toISOString();

  // Write result to Firestore
  await docRef.set(
    {
      reviewId,
      status: 'processed',
      sentimentScore: sentiment.score,
      sentimentLabel: sentiment.label,
      processedAt,
    },
    { merge: true },
  );

  // Publish review-processed event for the Notification Service
  const processedPayload = {
    reviewId,
    articleSlug: payload.articleSlug,
    authorId: payload.authorId,
    sentimentScore: sentiment.score,
    sentimentLabel: sentiment.label,
    processedAt,
  };

  await pubsub.topic(TOPIC_REVIEW_PROCESSED).publishMessage({
    json: processedPayload,
    attributes: { reviewId },
  });

  console.log(
    `[SentimentAnalyzer] Review ${reviewId} processed — label: ${sentiment.label}, score: ${sentiment.score}`,
  );

  // Return 204 No Content — Pub/Sub ACKs the message
  res.status(204).send();
}
