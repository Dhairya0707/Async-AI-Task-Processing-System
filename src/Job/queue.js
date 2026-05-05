import { Queue } from "bullmq";
import connection from "../db/redis.js";

const aiQueue = new Queue("ai-queue", { connection });

export default aiQueue;
