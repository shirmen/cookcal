# Recipe import function

The app posts recipe URLs to `POST /api/extract` on the `recipeApi` Firebase
HTTPS function. Deploy it with `firebase deploy --only functions:recipeApi`
from the repository root. Link imports require this function to be deployed.
