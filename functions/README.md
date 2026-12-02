# Recipe import function

The app posts recipe URLs to `POST /api/extract` and recipe names to
`POST /api/search` on the `recipeApi` Firebase HTTPS function. Deploy it with
`firebase deploy --only functions:recipeApi` from the repository root. When the
function is unavailable, the app attempts the page-reader fallback for link
imports and queries TheMealDB directly for name searches.
