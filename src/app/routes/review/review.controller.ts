import { NextFunction, Request, Response, Router } from 'express';
import auth from '../auth/auth';
import { createReview, getReviewStatusById, getReviewsByArticleSlug } from './review.service';

const router = Router();

/**
 * List all reviews for an article
 * @auth optional
 * @route {GET} /reviews?articleSlug=<slug>
 * @returns { reviews: ReviewListItem[] }
 */
router.get(
  '/reviews',
  auth.optional,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const slug = req.query.articleSlug as string;
      if (!slug) {
        res.status(422).json({ errors: { articleSlug: ["can't be blank"] } });
        return;
      }
      const reviews = await getReviewsByArticleSlug(slug);
      res.json({ reviews });
    } catch (error) {
      next(error);
    }
  },
);

/**
 * Submit a new review for an article (async processing via Pub/Sub)
 * @auth optional
 * @route {POST} /reviews
 * @bodyparam body  review text
 * @bodyparam articleSlug  slug of the article being reviewed
 * @returns 202 Accepted with { reviewId }
 */
router.post(
  '/reviews',
  auth.optional,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await createReview(req.body.review, req.auth?.user?.id);
      res.status(202).json(result);
    } catch (error) {
      next(error);
    }
  },
);

/**
 * Get processing status of a review
 * @auth optional
 * @route {GET} /reviews/:id/status
 * @param id  UUID of the review
 * @returns { reviewId, status, sentimentScore?, sentimentLabel?, processedAt? }
 */
router.get(
  '/reviews/:id/status',
  auth.optional,
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await getReviewStatusById(req.params.id);
      res.json(result);
    } catch (error) {
      next(error);
    }
  },
);

export default router;
