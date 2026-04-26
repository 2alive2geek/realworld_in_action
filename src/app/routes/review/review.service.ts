import { v4 as uuidv4 } from 'uuid';
import prisma from '../../../prisma/prisma-client';
import HttpException from '../../models/http-exception.model';
import { publishReviewSubmitted } from '../../pubsub/pubsub-client';
import { setReviewPending, getReviewStatus } from '../../firestore/firestore-client';
import { CreateReviewInput, ReviewStatusResponse, ReviewListItem } from './review.model';

export async function createReview(
  input: CreateReviewInput,
  authorId: number | undefined,
): Promise<{ reviewId: string }> {
  if (!input.body || input.body.trim().length === 0) {
    throw new HttpException(422, { errors: { body: ["can't be blank"] } });
  }
  if (!input.articleSlug || input.articleSlug.trim().length === 0) {
    throw new HttpException(422, { errors: { articleSlug: ["can't be blank"] } });
  }

  const article = await prisma.article.findUnique({
    where: { slug: input.articleSlug },
    select: { id: true, slug: true },
  });

  if (!article) {
    throw new HttpException(404, { errors: { article: ['not found'] } });
  }

  const reviewId = uuidv4();

  await prisma.review.create({
    data: {
      id: reviewId,
      body: input.body.trim(),
      articleId: article.id,
      authorId: authorId ?? null,
      status: 'pending',
    },
  });

  // Write initial pending state to Firestore so status endpoint always returns a result
  await setReviewPending(reviewId);

  // Publish event asynchronously — do not let a Pub/Sub failure block the 202 response
  publishReviewSubmitted({
    reviewId,
    body: input.body.trim(),
    articleSlug: article.slug,
    authorId: authorId ?? null,
    submittedAt: new Date().toISOString(),
  }).catch((err) => console.error('[PubSub] Failed to publish review-submitted:', err));

  return { reviewId };
}

export async function getReviewStatusById(reviewId: string): Promise<ReviewStatusResponse> {
  // Firestore is the authoritative store for processing status (updated by the Cloud Function)
  const firestoreDoc = await getReviewStatus(reviewId);

  if (firestoreDoc) {
    return {
      reviewId,
      status: firestoreDoc.status,
      sentimentScore: firestoreDoc.sentimentScore,
      sentimentLabel: firestoreDoc.sentimentLabel,
      processedAt: firestoreDoc.processedAt,
    };
  }

  // Fall back to checking Postgres (review was just created, Firestore write may not have landed yet)
  const review = await prisma.review.findUnique({
    where: { id: reviewId },
    select: { id: true, status: true },
  });

  if (!review) {
    throw new HttpException(404, { errors: { review: ['not found'] } });
  }

  return { reviewId: review.id, status: review.status as 'pending' | 'processed' };
}

export async function getReviewsByArticleSlug(slug: string): Promise<ReviewListItem[]> {
  const article = await prisma.article.findUnique({
    where: { slug },
    select: { id: true },
  });

  if (!article) {
    throw new HttpException(404, { errors: { article: ['not found'] } });
  }

  const rows = await prisma.review.findMany({
    where: { articleId: article.id },
    orderBy: { createdAt: 'desc' },
    select: { id: true, body: true, status: true, createdAt: true },
  });

  // Enrich with Firestore sentiment data where available
  const enriched = await Promise.all(
    rows.map(async (row) => {
      const fs = await getReviewStatus(row.id).catch(() => null);
      return {
        reviewId: row.id,
        body: row.body,
        status: fs?.status ?? row.status,
        createdAt: row.createdAt.toISOString(),
        sentimentScore: fs?.sentimentScore,
        sentimentLabel: fs?.sentimentLabel,
        processedAt: fs?.processedAt,
      } as ReviewListItem;
    }),
  );

  return enriched;
}
