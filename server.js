import app from "./src/app.js";
import connection from "./src/db/redis.js";
import aiTaskRoute from "./src/routes/ai-task.route.js";

app.get("/", (req, res) => {
  res.send("working nice");
});

app.register(aiTaskRoute, { prefix: "/api" });

app.listen({ port: 3000, host: "0.0.0.0" }, (err, add) => {
  if (err) {
    console.error("Server failed to start:", err.message);
    process.exit(1);
  }
  console.log("server is running on : ", add);
});
