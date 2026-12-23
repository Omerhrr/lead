# Deploying to jidout.rogan.live

## 1. DNS
Add an A record: `jidout.rogan.live` -> your VPS IP address.

## 2. Server
Your VPS already runs Caddy (`booklet-caddy-1`) on ports 80 and 443, so Jidout does not start its own.
It publishes no ports. Building needs about 2 GB of free memory (`free -h`). Running it takes about 1 GB, a part of which
is the headless browser used for JavaScript-only websites (capped at 768 MB).

Find the network Caddy is on:

    docker inspect -f '{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' booklet-caddy-1

## 3. Get the code and configure

    cd /opt
    git clone https://github.com/Omerhrr/lead.git jidout && cd jidout
    cp .env.example .env
    openssl rand -hex 32     # use as APP_SECRET
    nano .env

Set `APP_SECRET`, `OWNER_EMAIL`, `DEEPSEEK_API_KEY`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`.
If the command in step 2 printed something other than `booklet_booklet`, put it in `PROXY_NETWORK`.

## 4. Start

    docker compose up -d --build
    docker compose ps        # wait for jidout to show "healthy"

Then add the block in `deploy/Caddyfile` to Booklet's Caddyfile. To find that file on the server:

    docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{println}}{{end}}' booklet-caddy-1

Check it and reload, without restarting your other sites:

    docker exec booklet-caddy-1 caddy validate --config /etc/caddy/Caddyfile
    docker exec booklet-caddy-1 caddy reload --config /etc/caddy/Caddyfile

If Booklet's Caddyfile is kept in git, commit the block there too, or the next Booklet update may remove it.
If the reload does not pick up your edit, run `docker restart booklet-caddy-1` (a few seconds of downtime).

Open https://jidout.rogan.live and sign in with OWNER_EMAIL. If the email does not arrive:

    docker compose exec jidout bun scripts/login-link.ts you@example.com

## 5. Connect AI apps
- **Claude:** Settings, Connectors, Add custom connector, `https://jidout.rogan.live/mcp`.
- **ChatGPT:** turn on Developer mode, create an app with the same URL and OAuth. Some plans only allow read-only tools.
- **Claude Code and other clients:** `claude mcp add --transport http jidout https://jidout.rogan.live/mcp`
- **Scripts:** create a key in Settings; see https://jidout.rogan.live/docs

## Update
    git pull && docker compose up -d --build

## Alerts, calendar and reports
- **Alerts** go to OWNER_EMAIL; change that under Settings, Sender.
- **Calendar:** paste your calendar's private iCal address under Settings, Sender. Treat that
  address like a password. It is stored encrypted and never shown again.

## Back up
    docker compose stop jidout
    docker run --rm -v jidout_data:/data -v "$PWD":/out alpine tar czf /out/jidout-backup.tgz /data
    docker compose start jidout

Keep a copy of `.env` too: without the same APP_SECRET, stored mailbox passwords cannot be read.

## Sending limits
Gmail is built for person-to-person mail. Cold outreach at volume can get the account limited or
suspended, so use a separate address (ideally Google Workspace on its own domain), keep the daily
limits low, and only contact businesses that would plausibly want to hear from you.
