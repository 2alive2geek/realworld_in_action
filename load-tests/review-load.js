/**
 * k6 Load Test — Review submission throughput & end-to-end latency
 *
 * Run:
 *   k6 run load-tests/review-load.js
 *
 * Adjust API_BASE and ARTICLE_SLUG before running.
 */
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Rate, Counter } from 'k6/metrics';

// ── Configuration ────────────────────────────────────────────────────────────
const API_BASE   = __ENV.API_BASE   || 'http://localhost:3000/api';
const ARTICLE_SLUG = __ENV.ARTICLE_SLUG || 'welcome-to-realworld';

// ── Custom metrics ────────────────────────────────────────────────────────────
const submitLatency  = new Trend('review_submit_latency_ms', true);
const statusLatency  = new Trend('review_status_latency_ms', true);
const processedRate  = new Rate('review_processed_rate');
const submitErrors   = new Counter('review_submit_errors');

// ── Test profile ──────────────────────────────────────────────────────────────
export const options = {
  scenarios: {
    ramp_up: {
      executor: 'ramping-arrival-rate',
      startRate: 1,
      timeUnit: '1s',
      preAllocatedVUs: 20,
      maxVUs: 50,
      stages: [
        { duration: '30s', target: 5  },   // warm-up
        { duration: '60s', target: 20 },   // load
        { duration: '30s', target: 40 },   // peak
        { duration: '30s', target: 0  },   // cool-down
      ],
    },
  },
  thresholds: {
    review_submit_latency_ms: ['p(95)<500'],
    review_status_latency_ms: ['p(95)<300'],
    http_req_failed:          ['rate<0.01'],
  },
};

// ── Virtual user scenario ─────────────────────────────────────────────────────
export default function () {
  const body = randomReview();

  // 1. Submit review
  const submitStart = Date.now();
  const submitRes = http.post(
    `${API_BASE}/reviews`,
    JSON.stringify({ review: { body, articleSlug: ARTICLE_SLUG } }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  submitLatency.add(Date.now() - submitStart);

  const submitOk = check(submitRes, {
    'submit status is 202': (r) => r.status === 202,
    'submit returns reviewId': (r) => {
      try { return !!JSON.parse(r.body).reviewId; } catch { return false; }
    },
  });

  if (!submitOk) {
    submitErrors.add(1);
    return;
  }

  const { reviewId } = JSON.parse(submitRes.body);

  // 2. Poll status until processed (max 30s, 500ms interval)
  const maxWait = 20_000;
  const pollInterval = 500;
  const deadline = Date.now() + maxWait;
  let processed = false;

  while (Date.now() < deadline) {
    sleep(pollInterval / 1000);

    const statusStart = Date.now();
    const statusRes = http.get(`${API_BASE}/reviews/${reviewId}/status`);
    statusLatency.add(Date.now() - statusStart);

    check(statusRes, { 'status endpoint is 200': (r) => r.status === 200 });

    try {
      const data = JSON.parse(statusRes.body);
      if (data.status === 'processed') {
        processed = true;
        break;
      }
    } catch { /* ignore */ }
  }

  processedRate.add(processed ? 1 : 0);
}

// ── Helpers ───────────────────────────────────────────────────────────────────
const SAMPLES = [
  'This article is absolutely excellent and very helpful!',
  'Terrible content, waste of time and boring to read.',
  'An average piece, nothing special but not bad either.',
  'I love the in-depth analysis, brilliant work overall.',
  'Disappointing article, lots of errors and misleading information.',
  'Great insights, highly recommended to everyone interested in this topic.',
  'Mediocre at best, fails to deliver on its promises.',
  'Outstanding writeup, the best I have read on this subject.',
];

function randomReview() {
  return SAMPLES[Math.floor(Math.random() * SAMPLES.length)];
}
