// The two HTML pages of `bun run api:docs`. Both load their viewer from a CDN, so the
// repo needs no extra dependency, and both read the spec from the same origin.

export const SWAGGER_PAGE = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Maintenance Sim API</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      url: "./openapi.json",
      persistAuthorization: true,
      dom_id: "#swagger",
      docExpansion: "list",
      defaultModelsExpandDepth: 1,
    });
  </script>
</body>
</html>
`;

export const REDOC_PAGE = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8" /><title>Maintenance Sim API (Redoc)</title></head>
<body>
  <redoc spec-url="./openapi.json"></redoc>
  <script src="https://cdn.redoc.ly/redoc/latest/bundles/redoc.standalone.js"></script>
</body>
</html>
`;
