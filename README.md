# Review Sentiment Analysis — Distributed System (PCD Project 2)

Built on top of [RealWorld (Conduit)](https://github.com/gothinkster/realworld) Node.js/Express API.  
GCP project: `pcd-realworld` · region: `europe-west1`

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                            Client (browser)                                 │
│  POST /api/reviews ──────► Service A (Cloud Run)   WebSocket connection     │
│  GET  /api/reviews/:id/status (poll)          ◄──► Notification Service     │
└──────────────────────────────┬───────────────────────────┬─────────────────┘
                               │ publish                   │ pull sub
                    review-submitted topic        review-processed topic
                               │                           ▲
                    push sub   ▼                           │
             review-submitted-processor           review-processed-notifications-sub
                               │                           │                       
                               ▼                           │
                    ┌──────────────────────┐  publish      │
                    │   Cloud Function     │──────────►────┘
                    │  sentimentAnalyzer   │             Firestore
                    │  (gen2, HTTP trigger)│            reviews/{id}
                    └──────────────────────┘
```

> **Important**: the Cloud Function uses an **HTTP trigger**, not a Pub/Sub trigger.
> A standalone, persistent push subscription (`review-submitted-processor`) points to
> the function URL. This ensures messages are not lost when the function is redeployed
> (see [Deployment Issues](#deployment-issues--fixes)).

| Service | Technology | Deployment | URL |
|---------|-----------|------------|-----|
| Service A (RealWorld API + reviews) | Node.js 18 / Express / TypeScript / Prisma | Cloud Run | `https://service-a-1033419717616.europe-west1.run.app` |
| Sentiment Analyzer | Cloud Functions gen2 / Node.js 20 / HTTP trigger | Cloud Functions | — |
| Notification Service | Node.js / WebSocket (`ws`) | Cloud Run | — |
| Status store | Firestore (Native mode) | GCP native | `europe-west1` |
| Authoritative DB | Cloud SQL PostgreSQL (`conduit-db`, db-f1-micro, ENTERPRISE) | Cloud SQL | — |
| Event bus | Pub/Sub | GCP native | topics: `review-submitted`, `review-processed` |

---

## Local Development

### Prerequisites
- Node.js 20, Docker (for PostgreSQL), gcloud CLI

### 1 — Start PostgreSQL

```bash
docker run -d --name conduit-db \
  -e POSTGRES_PASSWORD=password -e POSTGRES_USER=user -e POSTGRES_DB=conduit \
  -p 5432:5432 postgres:16-alpine
```

### 2 — Environment variables

```bash
cp .env.example .env
# Edit .env — set DATABASE_URL, GOOGLE_CLOUD_PROJECT
```

### 3 — Run database migrations

```bash
npx prisma migrate deploy --schema src/prisma/schema.prisma
```

### 4 — Start Service A

```bash
npm run start
# API → http://localhost:3000
```

### 5 — Start Notification Service

```bash
cd notification-service && npm install && npm run dev
# WebSocket → ws://localhost:8080/ws?sessionId=<uuid>
```

### 6 — Deploy Cloud Function (Pub/Sub emulator)

```bash
# Start Pub/Sub emulator
gcloud beta emulators pubsub start --project=local-project
$(gcloud beta emulators pubsub env-init)

gcloud pubsub topics create review-submitted --project=local-project
gcloud pubsub topics create review-processed --project=local-project
gcloud pubsub subscriptions create review-processed-notifications-sub \
  --topic=review-processed --project=local-project

cd cloud-functions/sentiment-analyzer && npm install && npm run build
npx @google-cloud/functions-framework --target=sentimentAnalyzer --signature-type=cloudevent
```

### 7 — Open frontend

```bash
npx serve frontend
# Open http://localhost:3000 (or the port serve uses)
```

---

## GCP Deployment

```bash
PROJECT=<your-project-id>

# create cloud postgres instance
gcloud sql instances create conduit-db `
  --database-version=POSTGRES_16 `
  --tier=db-f1-micro `
  --edition=ENTERPRISE `
  --region=europe-west1 `
  --storage-size=10GB

# cloud sql proxy for migrations
.\cloud-sql-proxy.exe <instance_connection_name> --port <port_number>
$env:DATABASE_URL="postgresql://<user>:<password>@localhost:<port_number>/<db>"
npx prisma migrate deploy --schema src/prisma/schema.prisma

# topics & subscriptions
gcloud pubsub topics create review-submitted review-processed --project=$PROJECT
gcloud pubsub subscriptions create review-processed-notifications-sub `
  --topic=review-processed --ack-deadline=60 --project=$PROJECT

# service A
gcloud run deploy service-a `
  --source . `
  --region <region> `
  --platform managed `
  --allow-unauthenticated `
  --add-cloudsql-instances <cloud_sql_instance> `
  --set-env-vars "DATABASE_URL=postgresql://<user>:password@/<space>?host=/cloudsql/<cloud_sql_instance>,GOOGLE_CLOUD_PROJECT=<proj_name>,JWT_SECRET=<jwt_secret_string>,PUBSUB_TOPIC_REVIEW_SUBMITTED=review-submitted,PUBSUB_TOPIC_REVIEW_PROCESSED=review-processed"

# sentiment analyzer cloud function
cd cloud-functions/sentiment-analyzer && npm run build
gcloud functions deploy sentimentAnalyzer `
  --gen2 `
  --runtime=nodejs20 `
  --region=europe-west1 `
  --source=. `
  --entry-point=sentimentAnalyzer `
  --trigger-topic=review-submitted `
  --set-env-vars "GOOGLE_CLOUD_PROJECT=<proj_name>,PUBSUB_TOPIC_REVIEW_PROCESSED=review-processed" `
  --memory=256MB `
  --timeout=60s

# notification service
cd notification-service
gcloud run deploy notification-service `
  --source . `
  --region <region> `
  --platform managed `
  --allow-unauthenticated `
  --set-env-vars "GOOGLE_CLOUD_PROJECT=<proj_name>" `
  --set-env-vars "PUBSUB_SUBSCRIPTION_REVIEW_PROCESSED=review-processed-notifications-sub"
```

---

## API Reference

### POST /api/reviews

```json
// Body
{ "review": { "body": "Excellent article!", "articleSlug": "welcome-to-realworld" } }
// Response 202
{ "reviewId": "550e8400-e29b-41d4-a716-446655440000" }
```

### GET /api/reviews/:id/status

```json
// pending
{ "reviewId": "...", "status": "pending" }
// processed
{ "reviewId": "...", "status": "processed", "sentimentScore": 0.667, "sentimentLabel": "positive", "processedAt": "..." }
```

---

## Load Testing

```bash
k6 run load-tests/review-load.js
```

---

## Directory Structure

```
├── src/                           Service A (RealWorld + review endpoints)
│   └── app/
│       ├── pubsub/                Pub/Sub client
│       ├── firestore/             Firestore client
│       └── routes/review/         Review controller + service
├── cloud-functions/sentiment-analyzer/   GCP Cloud Function
├── notification-service/          WebSocket + Pub/Sub consumer
├── frontend/                      Minimal HTML+JS client
└── .env.example
```

---

## Original RealWorld README

## Getting Started

### Prerequisites

Run the following command to install dependencies:

```shell
npm install
```

### Environment variables

This project depends on some environment variables.
If you are running this project locally, create a `.env` file at the root for these variables.
Your host provider should included a feature to set them there directly to avoid exposing them.

Here are the required ones:

```
DATABASE_URL=
JWT_SECRET=
NODE_ENV=production
```

### Generate your Prisma client

Run the following command to generate the Prisma Client which will include types based on your database schema:

```shell
npx prisma generate
```

### Apply any SQL migration script

Run the following command to create/update your database based on existing sql migration scripts:

```shell
npx prisma migrate deploy
```

### Run the project

Run the following command to run the project:

```shell
npx nx serve api
```

### Seed the database

The project includes a seed script to populate the database:

```shell
npx prisma db seed
```

## Deploy on a remote server

Run the following command to:
- install dependencies
- apply any new migration sql scripts
- run the server

```shell
npm ci && npx prisma migrate deploy && node dist/api/main.js
```
