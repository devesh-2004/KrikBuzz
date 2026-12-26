import { ZodError } from "zod";

function formatZodIssues(issues) {
  return issues.map((issue) => ({
    path: issue.path.join(".") || "root",
    message: issue.message,
  }));
}

/**
 * Zod validation middleware.
 * Accepts either a Zod schema (defaults to validating req.body)
 * or an object map { body, query, params }.
 * Stores parsed payloads in req.validated without reassigning Express 5 read-only req.query.
 */
export function validate(schemaOrMap, target = "body") {
  const schemas =
    typeof schemaOrMap?.safeParse === "function"
      ? { [target]: schemaOrMap }
      : schemaOrMap;

  return (req, res, next) => {
    const validated = { ...(req.validated || {}) };

    for (const [key, schema] of Object.entries(schemas)) {
      if (!schema) continue;
      const result = schema.safeParse(req[key]);
      if (!result.success) {
        const issues =
          result.error instanceof ZodError ? result.error.issues : [];
        return res.status(400).json({
          error: "Validation failed",
          details: formatZodIssues(issues),
        });
      }
      validated[key] = result.data;
      if (key === "body") {
        req.body = result.data;
      }
    }

    req.validated = validated;
    return next();
  };
}
