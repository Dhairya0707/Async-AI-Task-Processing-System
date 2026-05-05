import Redis from "ioredis";
import "dotenv/config";

const connection = new Redis(process.env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

connection.on("connect", () => {
  console.log("redis connected");
});
connection.on("error", (err) => {
  console.log("redis connected fail error : " + err);
});

export default connection;
