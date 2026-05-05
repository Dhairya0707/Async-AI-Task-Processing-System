import { Worker } from "bullmq";
import { GoogleGenAI } from "@google/genai";
import connection from "../db/redis.js";
import "dotenv/config";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
});

const worker = new Worker(
  "ai-queue",
  async (job) => {
    console.log("Process job : " + job.id);

    const { prompt } = job.data;

    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
      });
      const result = response.text;
      console.log("AI Result:", result);
      return result;
    } catch (error) {
      console.error("AI Error:", error.message);
      throw error;
    }
  },
  {
    connection,
  },
);

worker.on("completed", (job) => {
  console.log("Job completed:", job.id);
});

worker.on("failed", (job, err) => {
  console.log("Job failed:", job.id, err.message);
});
