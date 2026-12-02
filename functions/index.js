import express from "express";
import { onRequest } from "firebase-functions/v2/https";
import { ExtractionError, extractRecipeFromUrl } from "./recipe-extractor.js";

const app = express();
app.use(express.json({ limit: "64kb" }));

app.post("/api/extract", async (req, res, next) => {
  try {
    const recipe = await extractRecipeFromUrl(req.body?.url);
    return res.status(200).json({ recipe });
  } catch (error) {
    return next(error);
  }
});

app.use((error, _req, res, next) => {
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({
      error: { code: "INVALID_JSON", message: "Malformed JSON in request body." },
    });
  }
  if (error.type === "entity.too.large") {
    return res.status(413).json({
      error: { code: "REQUEST_TOO_LARGE", message: "Request body is too large." },
    });
  }
  return next(error);
});

app.use((error, _req, res, _next) => {
  if (error instanceof ExtractionError) {
    return res.status(error.statusCode).json({
      error: { code: error.code, message: error.message },
    });
  }
  console.error("Unexpected error:", error);
  return res.status(500).json({
    error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred." },
  });
});

export const recipeApi = onRequest(
  {
    region: "us-central1",
    timeoutSeconds: 30,
    memory: "256MiB",
    maxInstances: 5,
    cors: true,
  },
  app,
);
