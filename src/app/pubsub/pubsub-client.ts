import { PubSub } from '@google-cloud/pubsub';

const pubSubClient = new PubSub({
  projectId: process.env.GOOGLE_CLOUD_PROJECT,
  // When running locally with PUBSUB_EMULATOR_HOST set, the client picks it up automatically.
  // In Cloud Run, Application Default Credentials are used automatically.
});

export const TOPIC_REVIEW_SUBMITTED = process.env.PUBSUB_TOPIC_REVIEW_SUBMITTED || 'review-submitted';
export const TOPIC_REVIEW_PROCESSED = process.env.PUBSUB_TOPIC_REVIEW_PROCESSED || 'review-processed';

export async function publishReviewSubmitted(payload: {
  reviewId: string;
  body: string;
  articleSlug: string;
  authorId: number | null;
  submittedAt: string;
}): Promise<string> {
  const topic = pubSubClient.topic(TOPIC_REVIEW_SUBMITTED);
  const messageId = await topic.publishMessage({
    json: payload,
    attributes: { reviewId: payload.reviewId },
  });
  return messageId;
}

export default pubSubClient;
