import { createTask, getTaskJob } from "../controllers/ai-task.controller.js";
import aiQueue from "../Job/queue.js";

const createBody = {
  body: {
    type: "object",
    required: ["prompt"],
    properties: {
      prompt: { type: "string", minLength: 2 },
    },
  },
  headers: {
    type: "object",
    required: ["idempotency-key"],
    properties: {
      "idempotency-key": { type: "string", minLength: 1 },
    },
  },
};

const getTask = {
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string" },
    },
  },
};
async function aiTaskRoute(fastify, options) {
  fastify.post(
    "/ai-task",
    {
      schema: createBody,
    },
    createTask,
  );

  fastify.get(
    "/ai-task/:id",
    {
      schema: getTask,
    },
    getTaskJob,
  );

  fastify.get("/admin/queue", async (req, res) => {
    try {
      // 1. Get high-level counts efficiently
      const counts = await aiQueue.getJobCounts(
        "waiting",
        "active",
        "completed",
        "failed",
        "delayed",
        "paused",
      );

      // 2. Get additional queue health metrics
      const isPaused = await aiQueue.isPaused();

      // Optional: Get the names of the jobs in the queue
      // const jobs = await aiQueue.getJobs(['waiting', 'active'], 0, 10);

      return res.status(200).send({
        statusCode: 200,
        message: "Queue health statistics retrieved successfully.",
        data: {
          queueName: aiQueue.name,
          status: isPaused ? "paused" : "healthy",
          metrics: {
            waiting: counts.waiting, // Jobs waiting for a worker
            active: counts.active, // Jobs currently being processed
            completed: counts.completed,
            failed: counts.failed,
            delayed: counts.delayed, // Jobs scheduled for later
            paused: counts.paused,
            total: Object.values(counts).reduce((a, b) => a + b, 0),
          },
          timestamp: new Date().toISOString(),
        },
      });
    } catch (error) {
      req.log.error(error);
      return res.status(500).send({
        statusCode: 500,
        error: "Internal Server Error",
        message: "Failed to fetch queue statistics.",
      });
    }
  });
}

export default aiTaskRoute;
