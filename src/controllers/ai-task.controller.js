import aiQueue from "../Job/queue.js";

export async function createTask(req, res) {
  try {
    const { prompt } = req.body;
    const key = req.headers["idempotency-key"];

    const exiting = await aiQueue.getJob(key);

    if (exiting) {
      return res.status(200).send({
        statusCode: 200,
        message: "Task already exists.",
        data: {
          jobId: exiting.id,
          status: await exiting.getState(),
        },
      });
    }

    const count = await aiQueue.getJobCounts("waiting", "delayed");
    if (count.waiting + count.delayed > 100) {
      return res.status(503).send({
        statusCode: 503,
        error: "Service Unavailable",
        message:
          "Server is busy processing other tasks. Please try again in a few minutes.",
      });
    }

    const job = await aiQueue.add(
      "ai-queue",
      {
        prompt: prompt,
      },
      {
        timeout: 6000,
        jobId: key,
        attempts: 2,
        backoff: {
          type: "exponential",
          delay: 2000,
        },
        removeOnComplete: 10,
        removeOnFail: false,
      },
    );

    return res.status(201).send({
      statusCode: 201,
      message: "Task successfully queued for processing.",
      data: {
        jobId: job.id,
        status: "queued",
        submittedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    return res.status(500).send({
      statusCode: 500,
      error: "Internal Server Error : " + error,
      message: "An unexpected error occurred while queuing your task.",
    });
  }
}

export async function getTaskJob(req, res) {
  try {
    const { id } = req.params;

    const job = await aiQueue.getJob(id);

    if (!job) {
      return res.status(404).send({
        statusCode: 404,
        error: "Not Found",
        message: "The requested task was not found.",
      });
    }

    const state = await job.getState();

    return res.status(200).send({
      statusCode: 200,
      message: "Task status retrieved successfully.",
      data: {
        jobId: job.id,
        status: state,
        result: job.returnvalue || null,
        failedReason: job.failedReason || null,
        progress: job.progress,
      },
    });
  } catch (error) {
    return res.status(500).send({
      statusCode: 500,
      error: "Internal Server Error :" + error,
      message: "An unexpected error occurred while fetching the task status.",
    });
  }
}
