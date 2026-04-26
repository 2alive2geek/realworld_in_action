import { Firestore } from '@google-cloud/firestore';

const firestore = new Firestore({
  projectId: process.env.GOOGLE_CLOUD_PROJECT,
  // FIRESTORE_EMULATOR_HOST env var is picked up automatically for local dev.
});

export const REVIEWS_COLLECTION = 'reviews';

export interface ReviewFirestoreDoc {
  reviewId: string;
  status: 'pending' | 'processed';
  sentimentScore?: number;
  sentimentLabel?: 'positive' | 'neutral' | 'negative';
  processedAt?: string;
}

export async function getReviewStatus(reviewId: string): Promise<ReviewFirestoreDoc | null> {
  const doc = await firestore.collection(REVIEWS_COLLECTION).doc(reviewId).get();
  if (!doc.exists) return null;
  return doc.data() as ReviewFirestoreDoc;
}

export async function setReviewPending(reviewId: string): Promise<void> {
  await firestore.collection(REVIEWS_COLLECTION).doc(reviewId).set({
    reviewId,
    status: 'pending',
  });
}

export default firestore;
