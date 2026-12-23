# Jidout

A personal outreach tool: finds companies on the web, writes each person an email, sends it from
your Gmail, reads the replies and answers the ones it safely can. Usable from its own screens,
a REST API, an in-app assistant, and any MCP client (Claude, ChatGPT and others).

## Run locally
    bun install
    cp .env.example .env      # fill in the keys
    bun run db:push
    bun run dev

Deploying: see [DEPLOY.md](DEPLOY.md).

## Layout (modular monolith)
    src/platform/   config, database, crypto, safe web requests, events. Depends on no module.
    src/modules/    identity, mail, llm, research, leads, knowledge, campaigns, outreach,
                    analytics, webhooks, billing, tools, assistant, mcp, worker.ts
    src/app/        thin routes and the screens

Modules use each other only through their `index.ts` (enforced by lint). `modules/tools` is the one
list of actions: screens, REST, MCP and the assistant all go through it, so add features there.

## Checks
    bun run typecheck && bun run lint && bun run build && bun run test

`test` runs the built app against local stand-ins for Gmail, DeepSeek, search and company websites.

## Behaviour worth knowing
- You get an email when someone is interested, a reply is waiting, a meeting is booked or something
  breaks, and a report on Mondays. Waiting replies are sent from Tasks with one click.
- Replies are read from the inbox and the spam folder.
- Meetings are noticed from Cal.com bookings or any calendar's private iCal address.
- An AI app you sign in to over MCP with write access has every action, including mailboxes, team,
  API keys and webhooks. It also reads mail written by strangers, so approve its actions with care.
  API keys and the in-app assistant do not get the account actions.
- Only approved leads are emailed. Only addresses published on a site, imported or typed are used.
- The email check covers syntax, throwaway and shared inboxes and whether the domain takes mail.
  It cannot prove one mailbox exists; bounces are suppressed and too many pause the mailbox.
- The autopilot answers only from reply facts and files; anything else becomes a task.
- No open or click tracking.
- LinkedIn: the app writes the note, you send it.
- One server process with SQLite. Do not run several copies against one database.

## SaaS later
Data is already scoped by workspace. Set `SIGNUP_MODE=open`, and implement `allow` in
`src/modules/billing` behind `BILLING_MODE=metered`; usage is already recorded.

## Finding leads

Open a campaign and choose **Find leads**. It searches the web in several rounds, follows
companies named on list pages, adds local businesses from OpenStreetMap (© OpenStreetMap
contributors; `OVERPASS_URL=off` disables it), or reads websites you paste. Only published
addresses are kept, and every site checked is listed with its result.

## Teaching it a business

Knowledge → "Businesses it has studied": give a website (up to 60 pages, PDFs included) or paste text.
Uploaded PDF, Word and text files are read too. Attach a source to one campaign and that campaign
answers only from its own sources. Use "Test a question" to see what it would reply.
Sites that only show text with JavaScript, and scanned PDFs, cannot be read.

## After updating the code

Run `bun run db:push` once so new database tables are created.
