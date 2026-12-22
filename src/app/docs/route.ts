import { config } from "@/platform/config"
import { escapeHtml, htmlPage } from "@/platform/http"
import { TOOLS, jsonSchema } from "@/modules/tools"

export const dynamic = "force-dynamic"
export function GET() {
  const rows = TOOLS.filter((t) => !t.appOnly).map((t) => {
    const s = jsonSchema(t) as { properties?: Record<string, unknown>; required?: string[] }
    const fields = Object.keys(s.properties ?? {}).map((k) => (s.required?.includes(k) ? `<b>${k}</b>` : k)).join(", ")
    return `<p><code>${t.name}</code><br>${escapeHtml(t.description)}<br><small>${fields || "no input"}</small></p>`
  })
  return htmlPage("Jidout API and MCP", `<p><b>MCP server:</b> <code>${escapeHtml(config.appUrl)}/mcp</code></p>
<p><b>REST:</b> <code>POST ${escapeHtml(config.appUrl)}/api/v1/&lt;action&gt;</code> with <code>Authorization: Bearer &lt;API key&gt;</code> and a JSON body. <a href="/api/v1/openapi.json">OpenAPI file</a>. Required fields are bold.</p>${rows.join("")}`, 200, true)
}
