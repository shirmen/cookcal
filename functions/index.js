import { onRequest } from "firebase-functions/v2/https";
import { createApp } from "./app.js";

export const recipeApi = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
    maxInstances: 5,
    cors: true,
  },
  createApp(),
);
