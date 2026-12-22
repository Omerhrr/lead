import { config } from "@/platform/config"
import { hmac, safeEqual } from "@/platform/crypto"
import { calBooking } from "@/modules/outreach"

export async function POST(req: Request) {
  const body = await req.text()
  if (!config.calSecret) return Response.json({ error: "CAL_WEBHOOK_SECRET is not set" }, { status: 503 })
  if (!safeEqual(req.headers.get("x-cal-signature-256") ?? "", hmac(config.calSecret, body))) return Response.json({ error: "bad signature" }, { status: 401 })
  const data = JSON.parse(body) as { triggerEvent: string; payload: Parameters<typeof calBooking>[1] }
  return Response.json({ matched: await calBooking(data.triggerEvent, data.payload ?? {}) })
}
