export class RecipeSearchError extends Error {
  constructor(message, statusCode = 404, code = "RECIPE_NOT_FOUND") {
    super(message);
    this.name = "RecipeSearchError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function validateQueryInput(body) {
  const rawQuery = body?.query ?? body?.name;
  if (typeof rawQuery !== "string" || !rawQuery.trim()) {
    throw new RecipeSearchError(
      "Request body must include a non-empty 'query' (or 'name') string.",
      400,
      "INVALID_QUERY",
    );
  }
  const query = rawQuery.trim().replace(/\s+/g, " ");
  if (query.length > 150) {
    throw new RecipeSearchError(
      "Recipe query must be 150 characters or fewer.",
      400,
      "QUERY_TOO_LONG",
    );
  }
  return query;
}

function formatMeal(meal) {
  const ingredients = [];
  for (let i = 1; i <= 20; i++) {
    const ingredient = String(meal[`strIngredient${i}`] || "").trim();
    const measure = String(meal[`strMeasure${i}`] || "").trim();
    if (ingredient) ingredients.push(measure ? `${measure} ${ingredient}` : ingredient);
  }
  return {
    name: String(meal.strMeal || "").trim(),
    image: String(meal.strMealThumb || "").trim(),
    ingredients,
    instructions: String(meal.strInstructions || "")
      .split(/\r?\n+/)
      .map((step) => step.trim())
      .filter(Boolean),
  };
}

export async function searchRecipeByName(query, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const endpoint = `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(query)}`;
  try {
    const response = await fetchImpl(endpoint, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new RecipeSearchError(
        `Upstream recipe service returned HTTP ${response.status}.`,
        502,
        "UPSTREAM_HTTP_ERROR",
      );
    }
    const data = await response.json();
    const meals = Array.isArray(data?.meals) ? data.meals : [];
    if (!meals.length) {
      throw new RecipeSearchError(`No recipe found matching "${query}".`, 404, "RECIPE_NOT_FOUND");
    }
    const lowerQuery = query.toLowerCase();
    const best = meals.find((meal) => String(meal.strMeal || "").trim().toLowerCase() === lowerQuery);
    return formatMeal(best || meals[0]);
  } catch (error) {
    if (error instanceof RecipeSearchError) throw error;
    if (error.name === "AbortError") {
      throw new RecipeSearchError(
        `Timed out after ${timeoutMs}ms searching for recipe.`,
        504,
        "SEARCH_TIMEOUT",
      );
    }
    throw new RecipeSearchError(`Failed to search recipe: ${error.message}`, 502, "SEARCH_ERROR");
  } finally {
    clearTimeout(timer);
  }
}
