import { download } from "@/modules/knowledge"

export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const file = await download((await params).token)
  if (!file) return new Response("Not found", { status: 404 })
  return new Response(new Uint8Array(file.data), {
    // always a download: an uploaded page must not run on our origin
    headers: { "Content-Type": "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` },
  })
}
