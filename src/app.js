import fastify from "fastify";
import cors from "cors";

const app = fastify({
  logger: false,
});

await app.register(cors, {
  origin: "*",
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
});

export default app;
