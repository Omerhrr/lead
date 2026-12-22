import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "crypto"
import { config } from "./config"

export const newToken = (bytes = 32) => randomBytes(bytes).toString("base64url")
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")
export const hmac = (secret: string, s: string) => createHmac("sha256", secret).update(s).digest("hex")

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

const key = () => createHash("sha256").update(`enc:${config.secret}`).digest()

export function encrypt(plain: string) {
  const iv = randomBytes(12)
  const c = createCipheriv("aes-256-gcm", key(), iv)
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()])
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64")
}

export function decrypt(data: string) {
  const buf = Buffer.from(data, "base64")
  const d = createDecipheriv("aes-256-gcm", key(), buf.subarray(0, 12))
  d.setAuthTag(buf.subarray(12, 28))
  return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8")
}
