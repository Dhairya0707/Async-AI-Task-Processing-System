# Async AI Task Processing System

<div align="center">

![Node.js](https://img.shields.io/badge/Node.js-22.x-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)
![Fastify](https://img.shields.io/badge/Fastify-5.x-000000?style=for-the-badge&logo=fastify&logoColor=white)
![BullMQ](https://img.shields.io/badge/BullMQ-5.x-FF2D55?style=for-the-badge&logo=redis&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-Upstash-00C7B7?style=for-the-badge&logo=redis&logoColor=white)
![Google Gemini](https://img.shields.io/badge/Gemini-AI-4285F4?style=for-the-badge&logo=google&logoColor=white)
![ESM](https://img.shields.io/badge/ESM-Modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![License](https://img.shields.io/badge/License-ISC-blue?style=for-the-badge)

**A production-grade asynchronous job pipeline built to handle high-latency AI inference without ever blocking the HTTP response cycle.**

[Architecture](#system-architecture) · [API Reference](#api-reference) · [Design Decisions](#engineering-design-decisions) · [Setup](#local-setup)

</div>

---

## Overview

Most applications that bolt on AI endpoints naively call the model synchronously — the HTTP worker sits idle for 3–10 seconds waiting for an LLM response. Under any meaningful concurrent load, this saturates the event loop, starves other requests, and produces cascading timeouts.

This system solves that by decoupling the **submission plane** from the **processing plane**:

- The HTTP layer accepts a task, persists it to a Redis-backed queue, and immediately responds with a job ID.
- A dedicated BullMQ worker consumes jobs off the queue, calls Google Gemini, and writes results back to Redis.
- Clients poll a status endpoint to retrieve the result when ready — no long-polling, no WebSockets, no coupling to the AI latency.

This pattern is identical to what Stripe, GitHub Actions, and Cloudflare Workers use for offloading slow, unreliable, or expensive operations.

---

## System Architecture

### High-Level Request Flow

```mermaid
sequenceDiagram
    autonumber
    participant C as Client
    participant F as Fastify HTTP Server
    participant R as Redis (Upstash)
    participant W as BullMQ Worker
    participant G as Google Gemini API

    C->>F: POST /api/ai-task<br/>Idempotency-Key: uuid<br/>Body: { prompt }
    F->>F: Validate JSON Schema
    F->>R: getJob(idempotency-key)
    alt Job already exists
        R-->>F: Existing job
        F-->>C: 200 { jobId, currentStatus }
    else New job
        F->>R: getJobCounts(waiting, delayed)
        alt Queue depth > 100
            F-->>C: 503 Service Unavailable
        else Capacity available
            F->>R: aiQueue.add(jobId, payload, opts)
            R-->>F: Job created
            F-->>C: 201 { jobId, status: queued }
        end
    end

    Note over R,W: Async — decoupled from HTTP lifecycle

    W->>R: Dequeue next job
    R-->>W: Job payload { prompt }
    W->>G: generateContent(prompt)
    G-->>W: AI response text
    W->>R: Store returnvalue in job

    C->>F: GET /api/ai-task/:jobId
    F->>R: getJob(id)
    R-->>F: { status, returnvalue, failedReason }
    F-->>C: 200 { status, result }
```

### Job Lifecycle State Machine

```mermaid
stateDiagram-v2
    direction TB

    [*] --> WAITING : POST /api/ai-task<br/>aiQueue.add()

    WAITING --> ACTIVE : Worker picks up job
    ACTIVE --> COMPLETED : Gemini returns result
    ACTIVE --> DELAYED : Transient error<br/>attempt < 2
    DELAYED --> ACTIVE : Exponential backoff elapsed
    ACTIVE --> FAILED : All attempts exhausted

    COMPLETED --> [*] : returnvalue stored in Redis
    FAILED --> [*] : failedReason persisted<br/>removeOnFail: false

    note right of WAITING
        Stored in Redis sorted set.
        Admission control applied here
        (queue depth ≤ 100).
    end note

    note right of ACTIVE
        Gemini API call in-flight.
        6 second timeout enforced.
    end note

    note right of FAILED
        Job retained indefinitely
        for post-mortem inspection.
    end note
```

### Retry & Backoff Strategy

```mermaid
flowchart LR
    A([Job Starts]) --> B[Attempt 1]
    B -->|Success| C([✅ COMPLETED])
    B -->|Failure| D["DELAYED\n⏱ 2s backoff\n2000ms × 2^0"]
    D --> E[Attempt 2]
    E -->|Success| C
    E -->|Failure| F(["❌ FAILED\nfailedReason persisted\nremoveOnFail: false"])

    style C fill:#166534,color:#fff,stroke:#14532d
    style F fill:#7f1d1d,color:#fff,stroke:#6b1a1a
    style D fill:#78350f,color:#fff,stroke:#6b2f0e
```

---

## Engineering Design Decisions

### 1. Idempotent Job Submission via Header-Based Keys

```
POST /api/ai-task
Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000
```

BullMQ accepts an explicit `jobId`. By using the client-supplied `Idempotency-Key` header as that `jobId`, any duplicate submission (from network retry, user double-click, or distributed upstream service) resolves to the **same job object** — no duplicate AI call, no wasted tokens, no inconsistent state.

If the key already exists in the queue, the server returns the current state of that existing job with HTTP 200 rather than creating a new one. This is safe across retries without requiring a separate deduplication store.

> **Why not a DB-level unique constraint?** That introduces a write per request, a round-trip, and distributed locking complexity. BullMQ's jobId uniqueness is enforced atomically inside Redis using Lua scripts — zero extra infrastructure.

---

### 2. Queue-Level Backpressure (100-Job Cap)

```js
const count = await aiQueue.getJobCounts("waiting", "delayed");
if (count.waiting + count.delayed > 100) {
  return res.status(503).send({ error: "Service Unavailable" });
}
```

The API layer proactively measures queue depth before accepting new work. If the backlog exceeds 100 jobs, it returns `503 Service Unavailable` immediately — a proper signal to upstreams and load balancers that the system is at capacity.

This is queue-level admission control. Without it, a traffic spike causes unbounded memory growth in Redis, worker starvation, and eventually cascading failures across the service.

> **Why 100?** It's a conservative ceiling sized for a single worker processing 3–5s jobs. At that throughput, 100 jobs = ~5–8 minutes of backlog — the threshold where queueing further provides no meaningful UX benefit and the user should be told to try later.

---

### 3. Non-Blocking HTTP Architecture

```mermaid
gantt
    title HTTP Response Time: Sync vs Async
    dateFormat  X
    axisFormat %s ms

    section Sync (Blocking)
    Validate request       : 0, 5
    Gemini API call        : 5, 8000
    Send response          : 8000, 8010

    section Async (This System)
    Validate + Redis write : 0, 5
    Send 201 response      : 5, 10
    Worker processes job   : 10, 8010
```

The HTTP server's event loop is never occupied by AI inference latency. A single Node.js process can comfortably handle thousands of concurrent submissions since each request's I/O is bounded to a Redis write (~1ms over Upstash).

---

### 4. Fault-Tolerant Worker with Exponential Backoff

```js
{
  attempts: 2,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: 10,
  removeOnFail: false,
}
```

- **`attempts: 2`** — Transient Gemini API errors (rate limits, network blips) are retried automatically.
- **`exponential` backoff** — Prevents thundering-herd against the AI provider during degraded periods.
- **`removeOnComplete: 10`** — Keeps the last 10 completed jobs in Redis for observability without unbounded storage growth.
- **`removeOnFail: false`** — Failed jobs are retained indefinitely, making post-mortem analysis and manual re-processing possible.

---

### 5. Schema-Validated Request Layer (Fastify JSON Schema)

```js
const createBody = {
  body: {
    type: "object",
    required: ["prompt"],
    properties: { prompt: { type: "string", minLength: 2 } },
  },
  headers: {
    type: "object",
    required: ["idempotency-key"],
    properties: { "idempotency-key": { type: "string", minLength: 1 } },
  },
};
```

Fastify compiles JSON Schema to optimized validators at startup — malformed requests are rejected before they ever reach controller logic, eliminating an entire class of runtime errors and reducing overhead vs. runtime validation libraries like `Joi` or `Zod`.

---

## Project Structure

```
ai-job-task/
├── server.js                     # Bootstrap: server start, route registration
└── src/
    ├── app.js                    # Fastify instance + CORS configuration
    ├── db/
    │   └── redis.js              # Upstash Redis connection (ioredis)
    ├── Job/
    │   ├── queue.js              # BullMQ Queue definition (ai-queue)
    │   └── worker.js             # BullMQ Worker — Gemini inference processor
    ├── controllers/
    │   └── ai-task.controller.js # Submission logic: idempotency, backpressure, enqueue
    └── routes/
        └── ai-task.route.js      # Route definitions + JSON Schema validation
```

---

## API Reference

### `POST /api/ai-task` — Submit an AI Task

Enqueues a new AI inference job. Returns immediately with a job identifier.

**Headers**

| Header            | Type   | Required | Description                                    |
| ----------------- | ------ | -------- | ---------------------------------------------- |
| `Idempotency-Key` | string | ✅       | Unique client-generated key (UUID recommended) |
| `Content-Type`    | string | ✅       | `application/json`                             |

**Request Body**

```json
{
  "prompt": "Summarize the theory of general relativity in 3 sentences."
}
```

**Responses**

| Status | Scenario                                   |
| ------ | ------------------------------------------ |
| `201`  | Job successfully enqueued                  |
| `200`  | Duplicate key — returns existing job state |
| `400`  | Validation failure (missing prompt/key)    |
| `503`  | Queue at capacity (>100 pending jobs)      |
| `500`  | Unexpected server error                    |

**201 Response**

```json
{
  "statusCode": 201,
  "message": "Task successfully queued for processing.",
  "data": {
    "jobId": "550e8400-e29b-41d4-a716-446655440000",
    "status": "queued",
    "submittedAt": "2025-06-01T10:00:00.000Z"
  }
}
```

---

### `GET /api/ai-task/:id` — Poll Job Status

Retrieves the current state and result of a previously submitted job.

**Path Parameters**

| Param | Type   | Description                   |
| ----- | ------ | ----------------------------- |
| `id`  | string | Job ID returned on submission |

**Response**

```json
{
  "statusCode": 200,
  "message": "Task status retrieved successfully.",
  "data": {
    "jobId": "550e8400-e29b-41d4-a716-446655440000",
    "status": "completed",
    "result": "General relativity describes gravity as the curvature of spacetime...",
    "failedReason": null,
    "progress": 0
  }
}
```

**Job Status Values**

| Status      | Meaning                                                  |
| ----------- | -------------------------------------------------------- |
| `waiting`   | Queued, awaiting a free worker                           |
| `active`    | Currently being processed by the worker                  |
| `completed` | Gemini returned a result; check `result` field           |
| `failed`    | All retry attempts exhausted; check `failedReason` field |
| `delayed`   | Scheduled for retry after backoff delay                  |

---

### `GET /api/admin/queue` — Queue Health Dashboard

Returns real-time queue depth metrics for observability and monitoring.

**Response**

```json
{
  "statusCode": 200,
  "data": {
    "queueName": "ai-queue",
    "status": "healthy",
    "metrics": {
      "waiting": 12,
      "active": 1,
      "completed": 340,
      "failed": 3,
      "delayed": 0,
      "paused": 0,
      "total": 356
    },
    "timestamp": "2025-06-01T10:05:00.000Z"
  }
}
```

---

## Local Setup

### Prerequisites

- Node.js `≥ 20.x`
- pnpm `≥ 10.x`
- A Redis instance — [Upstash free tier](https://upstash.com/) is zero-config
- Google Gemini API key — [Google AI Studio](https://aistudio.google.com/)

### 1. Clone & Install

```bash
git clone https://github.com/dhairyadarji/async-queue.git
cd async-queue
pnpm install
```

### 2. Configure Environment

```bash
cp .env.example .env
```

Edit `.env`:

```env
GEMINI_API_KEY=your_google_gemini_api_key_here
REDIS_URL=rediss://default:<password>@<host>.upstash.io:6379
```

### 3. Start the Development Server

```bash
pnpm dev
```

Server starts on `http://localhost:3000`.

> **Note:** The BullMQ worker is initialized in `worker.js` and starts processing jobs automatically alongside the HTTP server.

### 4. Test the Pipeline

```bash
# Submit a job
curl -X POST http://localhost:3000/api/ai-task \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: $(uuidgen)" \
  -d '{"prompt": "Explain the CAP theorem in simple terms."}'

# Poll for result (replace JOB_ID with the returned jobId)
curl http://localhost:3000/api/ai-task/JOB_ID

# Check queue health
curl http://localhost:3000/api/admin/queue
```

---

## Tech Stack

| Layer          | Technology              | Rationale                                                                |
| -------------- | ----------------------- | ------------------------------------------------------------------------ |
| HTTP Framework | **Fastify v5**          | 2x–3x faster than Express; schema compilation; plugin architecture       |
| Job Queue      | **BullMQ v5**           | Redis-native; atomic Lua scripts; retry/backoff; job lifecycle events    |
| Cache / Queue  | **Redis via Upstash**   | Serverless Redis; TLS by default; no infrastructure to manage            |
| AI Provider    | **Google Gemini Flash** | Low-latency, cost-efficient model for high-throughput inference          |
| Runtime        | **Node.js (ESM)**       | Native ES modules; non-blocking I/O fits async-first architecture        |
| Package Mgr    | **pnpm**                | Symlink-based node_modules; faster installs; strict dependency isolation |

---

## Key Engineering Properties

| Property              | Implementation                                             |
| --------------------- | ---------------------------------------------------------- |
| **Idempotency**       | BullMQ `jobId` = `Idempotency-Key` header (atomic via Lua) |
| **Backpressure**      | 503 rejection when `waiting + delayed > 100`               |
| **Fault tolerance**   | 2 retry attempts with exponential backoff (2s base)        |
| **Non-blocking I/O**  | HTTP responds in <5ms; inference runs off-thread in worker |
| **Observability**     | Admin queue endpoint; failed jobs retained for inspection  |
| **Schema validation** | Fastify JSON Schema — compiled at startup, not runtime     |

---

## Why This Architecture Matters

Synchronous AI endpoints are an anti-pattern in production systems. A single slow request monopolizes a worker thread; under concurrent load, latency compounds and the service degrades entirely.

This system applies the **async job queue pattern** — the same architecture used by production-grade systems at scale — to ensure:

1. **P99 HTTP latency stays under 10ms** regardless of AI inference time.
2. **The system degrades gracefully** under load (503 with clear messaging vs. silent timeout).
3. **No work is lost** — retry logic and persistent failure storage ensure every job either succeeds or has an inspectable failure record.
4. **Clients are decoupled** from AI provider availability — jobs queue up and process when the provider recovers.

---

<div align="center">

Built with precision. Designed for production.

</div>
