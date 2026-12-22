// Public description of the API, for code generators and GPT actions.
import { config } from "@/platform/config"
import { CORS } from "@/platform/http"
import { TOOLS, jsonSchema } from "@/modules/tools"

export const dynamic = "force-dynamic"
export function GET() {
  return Response.json({
    openapi: "3.1.0",
    info: { title: "Jidout API", version: "1.0.0" },
    servers: [{ url: config.appUrl }],
    components: { securitySchemes: { apiKey: { type: "http", scheme: "bearer" } } },
    security: [{ apiKey: [] }],
    paths: Object.fromEntries(TOOLS.filter((t) => !t.appOnly).map((t) => [`/api/v1/${t.name}`, {
      post: {
        operationId: t.name, summary: t.title, description: t.description,
        requestBody: { required: true, content: { "application/json": { schema: jsonSchema(t) } } },
        responses: { "200": { description: "Result", content: { "application/json": { schema: { type: "object" } } } } },
      },
    }])),
  }, { headers: CORS })
}
