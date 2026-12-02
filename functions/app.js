import express from "express";
import { ExtractionError, extractRecipeFromUrl } from "./recipe-extractor.js";
import { RecipeSearchError, searchRecipeByName, validateQueryInput } from "./recipe-search.js";

export function createApp({ search = searchRecipeByName, extract = extractRecipeFromUrl } = {}) {
  const app = express();
  app.use(express.json({ limit: "64kb" }));

  app.post("/api/extract", async (req, res, next) => {
    try {
      const recipe = await extract(req.body?.url);
      return res.status(200).json({ recipe });
    } catch (error) {
      return next(error);
    }
  });

  app.post("/api/search", async (req, res, next) => {
    try {
      const query = validateQueryInput(req.body);
      const recipe = await search(query);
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
    if (error instanceof ExtractionError || error instanceof RecipeSearchError) {
      return res.status(error.statusCode).json({
        error: { code: error.code, message: error.message },
      });
    }
    console.error("Unexpected error:", error);
    return res.status(500).json({
      error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected error occurred." },
    });
  });
  return app;
}
