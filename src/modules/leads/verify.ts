// Honest checks only: syntax, throwaway providers, role inboxes and whether the
// domain accepts mail. Whether one particular mailbox exists is not knowable
// without sending; bounces are caught and suppressed afterwards.
import { promises as dns } from "dns"
import { config } from "@/platform/config"

const DISPOSABLE = new Set(["mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com", "yopmail.com", "trashmail.com", "sharklasers.com", "getnada.com"])
const ROLE = /^(info|contact|hello|hi|sales|support|admin|office|team|enquiries|inquiries|mail|help|marketing|hr|careers|jobs|billing|accounts|press)@/
const NEVER = /^(no-?reply|do-?not-?reply|abuse|postmaster|mailer-daemon|privacy|legal|webmaster)@/

export async function verifyEmail(email: string): Promise<{ status: "valid" | "risky" | "invalid"; reason: string }> {
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) return { status: "invalid", reason: "syntax" }
  const domain = email.split("@")[1].toLowerCase()
  if (DISPOSABLE.has(domain)) return { status: "invalid", reason: "disposable" }
  if (NEVER.test(email)) return { status: "invalid", reason: "not a person's inbox" }
  if (!config.allowPrivateFetch) {
    try {
      const mx = await dns.resolveMx(domain)
      if (!mx.length || mx.every((m) => m.exchange === "" || m.exchange === ".")) return { status: "invalid", reason: "domain takes no mail" }
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      return code === "ENOTFOUND" || code === "ENODATA"
        ? { status: "invalid", reason: "domain takes no mail" }
        : { status: "risky", reason: "could not check the domain" }
    }
  }
  if (ROLE.test(email)) return { status: "risky", reason: "shared inbox" }
  return { status: "valid", reason: "domain accepts mail" }
}
