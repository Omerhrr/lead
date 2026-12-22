import { actorForApiKey, type Actor } from "@/modules/identity"
import { actorForAccessToken } from "./oauth"

export * as oauth from "./oauth"
export { handleMcp } from "./server"

/** OAuth access token (Claude, ChatGPT) or API key (scripts and other clients). */
export const actorForBearer = (token: string): Promise<Actor | null> =>
  token.startsWith("jdat_") ? actorForAccessToken(token) : actorForApiKey(token)
