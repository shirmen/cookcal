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

async function fetchMealDB(endpoint, { fetchImpl, timeoutMs }, action) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
    return await response.json();
  } catch (error) {
    if (error instanceof RecipeSearchError) throw error;
    if (error.name === "AbortError") {
      throw new RecipeSearchError(
        `Timed out after ${timeoutMs}ms ${action}.`,
        504,
        "SEARCH_TIMEOUT",
      );
    }
    throw new RecipeSearchError(`Failed to load recipes: ${error.message}`, 502, "SEARCH_ERROR");
  } finally {
    clearTimeout(timer);
  }
}

function normalizeMeal(meal) {
  return {
    ...formatMeal(meal),
    id: String(meal.idMeal || ""),
    category: String(meal.strCategory || ""),
    area: String(meal.strArea || ""),
  };
}

export async function searchMealsByFirstLetter(letter, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const firstLetter = String(letter || "").toLowerCase();
  if (!/^[a-z]$/.test(firstLetter)) {
    throw new RecipeSearchError("A single A–Z letter is required.", 400, "INVALID_LETTER");
  }
  const data = await fetchMealDB(
    `https://www.themealdb.com/api/json/v1/1/search.php?f=${firstLetter}`,
    { fetchImpl, timeoutMs },
    "loading recipes",
  );
  return (Array.isArray(data?.meals) ? data.meals : [])
    .map((meal) => normalizeMeal(meal))
    .filter((meal) => meal.id);
}

export async function searchMealsByCategory(
  category,
  { fetchImpl = fetch, timeoutMs = 10000, limit = 2 } = {},
) {
  const name = String(category || "").trim();
  if (!name || name.length > 50) {
    throw new RecipeSearchError("A valid recipe category is required.", 400, "INVALID_CATEGORY");
  }
  const data = await fetchMealDB(
    `https://www.themealdb.com/api/json/v1/1/filter.php?c=${encodeURIComponent(name)}`,
    { fetchImpl, timeoutMs },
    "loading recipe categories",
  );
  const candidates = Array.isArray(data?.meals) ? data.meals.slice(0, Math.max(1, limit)) : [];
  const details = await Promise.all(
    candidates.map(async (candidate) => {
      const lookup = await fetchMealDB(
        `https://www.themealdb.com/api/json/v1/1/lookup.php?i=${encodeURIComponent(candidate.idMeal)}`,
        { fetchImpl, timeoutMs },
        "loading recipe details",
      );
      const meal = Array.isArray(lookup?.meals) ? lookup.meals[0] : null;
      return meal ? normalizeMeal(meal) : null;
    }),
  );
  return details.filter((meal) => meal?.id && meal.name && meal.image && meal.ingredients.length && meal.instructions.length);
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
