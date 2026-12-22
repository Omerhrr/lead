import { db } from "@/platform/db"
import { DAY } from "@/platform/time"

export async function overview(workspaceId: string, campaignId?: string) {
  const where = { workspaceId, ...(campaignId ? { campaignId } : {}) }
  const count = (w: object) => db.lead.count({ where: { ...where, ...w } })
  const [leads, approved, contacted, replied, interested, booked, bounced, unsubscribed, openTasks] = await Promise.all([
    count({}), count({ status: "approved" }), count({ touchCount: { gt: 0 } }), count({ messages: { some: { direction: "in", intent: { not: "out_of_office" } } } }),
    count({ isHot: true }), count({ stage: "booked" }), count({ stage: "bounced" }), count({ stage: "unsubscribed" }),
    db.task.count({ where: { workspaceId, status: "open" } }),
  ])
  const sent = await db.message.findMany({
    where: { direction: "out", status: "sent", createdAt: { gte: new Date(Date.now() - 14 * DAY) }, lead: where },
    select: { createdAt: true },
  })
  const daily = Array.from({ length: 14 }, (_, i) => {
    const day = new Date(Date.now() - (13 - i) * DAY).toISOString().slice(0, 10)
    return { day, sent: sent.filter((m) => m.createdAt.toISOString().startsWith(day)).length }
  })
  return { leads, approved, contacted, replied, interested, booked, bounced, unsubscribed, openTasks, replyRate: contacted ? replied / contacted : 0, daily }
}

export async function campaignList(workspaceId: string, archived = false) {
  const rows = await db.campaign.findMany({ where: { workspaceId, status: archived ? "archived" : { not: "archived" } }, orderBy: { createdAt: "desc" } })
  return Promise.all(rows.map(async (c) => {
    const s = await overview(workspaceId, c.id)
    return {
      id: c.id, name: c.name, status: c.status, pauseReason: c.pauseReason, sourcingNote: c.sourcingNote, sourcing: c.sourcingTarget > 0,
      leads: s.leads, approved: s.approved, contacted: s.contacted, replied: s.replied, interested: s.interested, booked: s.booked,
    }
  }))
}

export async function variantStats(campaignId: string) {
  const variants = await db.variant.findMany({ where: { campaignId } })
  return Promise.all(variants.map(async (v) => ({
    ...v,
    sent: await db.lead.count({ where: { campaignId, variantId: v.id, touchCount: { gt: 0 } } }),
    interested: await db.lead.count({ where: { campaignId, variantId: v.id, isHot: true } }),
  })))
}
