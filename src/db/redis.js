import Redis from "ioredis";

const connection = new Redis(
  "rediss://default:gQAAAAAAAboEAAIgcDFjOTgxZGExNjNhMDE0Mjk0OWQwZmJkYzc3ZThlY2M4Ng@active-mullet-113156.upstash.io:6379",
  {
    maxRetriesPerRequest: null,
  },
);

connection.on("connect", () => {
  console.log("redis connected");
});
connection.on("error", (err) => {
  console.log("redis connected fail error : " + err);
});

export default connection;
