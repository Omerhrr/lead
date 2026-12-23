// The only place that reads process.env.
const env = (k: string) => process.env[k]?.trim() || ""

export const config = {
  get appUrl() { return (env("APP_URL") || "http://localhost:3000").replace(/\/$/, "") },
  get secret() {
    const s = env("APP_SECRET")
    if (s.length >= 32) return s
    if (process.env.NODE_ENV === "production") throw new Error("APP_SECRET must be set to 32+ characters")
    return "development-only-secret-development-only"
  },
  get ownerEmail() { return env("OWNER_EMAIL").toLowerCase() },
  /** closed: only the owner and invited people. open: anyone may create a workspace (SaaS). */
  get signup() { return env("SIGNUP_MODE") === "open" ? "open" : "closed" },
  get billing() { return env("BILLING_MODE") === "metered" ? "metered" : "off" },
  llm: {
    get key() { return env("DEEPSEEK_API_KEY") },
    get baseUrl() { return (env("LLM_BASE_URL") || "https://api.deepseek.com").replace(/\/$/, "") },
    get model() { return env("LLM_MODEL") || "deepseek-flash" },
  },
  gmail: {
    get user() { return env("GMAIL_USER").toLowerCase() },
    // Google shows app passwords in groups of four
    get password() { return env("GMAIL_APP_PASSWORD").replace(/\s/g, "") },
    get smtpHost() { return env("SMTP_HOST") || "smtp.gmail.com" },
    get smtpPort() { return Number(env("SMTP_PORT") || 465) },
    get imapHost() { return env("IMAP_HOST") || "imap.gmail.com" },
    get imapPort() { return Number(env("IMAP_PORT") || 993) },
    get insecure() { return env("MAIL_INSECURE") === "true" }, // tests only
  },
  search: {
    get searxngUrl() { return env("SEARXNG_URL").replace(/\/$/, "") },
    get serperKey() { return env("SERPER_API_KEY") },
    get braveKey() { return env("BRAVE_API_KEY") },
    /** OpenStreetMap business listings; "off" disables */
    get overpassUrl() {
      const v = env("OVERPASS_URL")
      return v === "off" ? "" : v || "https://overpass.private.coffee/api/interpreter"
    },
  },
  get allowPrivateFetch() { return env("ALLOW_PRIVATE_FETCH") === "true" }, // tests only
  /** a headless Chrome for pages that need JavaScript: its DevTools address, or a local binary */
  get rendererUrl() { return env("RENDERER_URL") },
  get chromiumPath() { return env("CHROMIUM_PATH") },
  get calSecret() { return env("CAL_WEBHOOK_SECRET") },
  get workerEnabled() { return env("WORKER_ENABLED") !== "false" },
  get workerMs() { return Number(env("WORKER_INTERVAL_MS")) || 60_000 },
  /** autopilot waits this long before answering, so it does not look instant */
  get replyDelayMs() { return Number(env("REPLY_DELAY_MS") || 300_000) },
  get dataDir() { return env("DATA_DIR") || "data" },
}
