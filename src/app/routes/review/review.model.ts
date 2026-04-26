export interface CreateReviewInput {
  body: string;
  articleSlug: string;
}

export interface ReviewStatusResponse {
  reviewId: string;
  status: 'pending' | 'processed';
  sentimentScore?: number;
  sentimentLabel?: 'positive' | 'neutral' | 'negative';
  processedAt?: string;
}

export interface ReviewListItem {
  reviewId: string;
  body: string;
  status: string;
  createdAt: string;
  sentimentScore?: number;
  sentimentLabel?: string;
  processedAt?: string;
}
