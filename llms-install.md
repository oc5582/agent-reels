# Installing Agent Reels (for AI coding agents)

Agent Reels is an MCP server plus a web feed. It runs in one Docker container on the user's computer. You start the container, then connect to it over HTTP. Do not add it as a `command` server: a second copy would have its own separate feed.

## 1. Check Docker

The user needs [Docker](https://docs.docker.com/get-docker/) with Compose v2.24 or later, and it must be running. If it is missing, ask the user to install it. Don't install it for them without asking.

## 2. Get the code

```bash
git clone https://github.com/oc5582/agent-reels.git
cd agent-reels
```

## 3. Settings (optional)

It works with no settings and no API keys: the voice is free and runs locally. To change something, copy the example file and edit `.env`:

```bash
cp .env.example .env
```

Everything in it is optional. The ones people use:

| Setting | What it does |
| --- | --- |
| `OWNER_NAME` | The user's first name, used in some spoken intros. |
| `TIMEZONE` | Time zone for the times on reels, e.g. `Europe/London`. Default: UTC. |
| `ANTHROPIC_API_KEY` | Splits free-text reports with Claude instead of the built-in rules. |
| `OPENAI_API_KEY` or `ELEVENLABS_API_KEY` | Uses a paid voice instead of the free one. |
| `TELEGRAM_BOT_TOKEN` | Also sends reels to Telegram. |

With any of these keys or the bot token set, some text or videos are sent to that service. Ask the user to type keys into `.env` themselves, and don't print them.

## 4. Start it

```bash
docker compose up -d
```

The first start downloads about 1.4 GB, so allow several minutes. If port 8787 is already in use, the top of `docker-compose.yml` shows how to use another one.

## 5. Get the feed link and key

macOS and Linux:

```bash
docker compose logs agent-reels | grep Feed
```

Windows PowerShell:

```powershell
docker compose logs agent-reels | Select-String Feed
```

This prints the feed link, which ends in `?key=...`. That key is also in the file `data/token`. It gives full access to the feed, so treat it like a password.

## 6. Add the MCP server

For Cline, add this to the MCP settings file (`cline_mcp_settings.json`), next to any servers already there. Replace `YOUR_TOKEN` with the key.

```json
{
  "mcpServers": {
    "agent-reels": {
      "type": "streamableHttp",
      "url": "http://localhost:8787/mcp",
      "headers": { "Authorization": "Bearer YOUR_TOKEN" },
      "disabled": false,
      "autoApprove": []
    }
  }
}
```

Keep `"type": "streamableHttp"`. Without it Cline uses the older SSE transport, which this server does not support. For other clients, see "Connect a Claude agent" in [README.md](README.md).

## 7. Check that it works

1. Open `http://localhost:8787/healthz`. It should show `{"ok":true}`.
2. The client should list four tools: `post_moment`, `post_report`, `get_replies` and `list_moments`.
3. Call `post_moment` with:

   ```json
   {
     "agent": "Setup check",
     "status": "needs_you",
     "headline": "Agent Reels is working",
     "summary": "This is a test reel. Tap Yes to check that answers come back.",
     "ask": { "type": "approve", "question": "Did this reel play?" }
   }
   ```

4. Call `list_moments` until `render_state` is `ready`. This usually takes 1 to 3 minutes.
5. Ask the user to open the feed link from step 5, watch the reel and tap **Yes**.
6. Call `get_replies` with `{"agent": "Setup check"}`. It should return one reply with `kind` set to `approve`.

## If something fails

- **401 error:** the key is wrong or missing. Copy it again from `data/token`.
- **Can't connect:** check that Docker is running, then run `docker compose up -d` again.
- **The computer runs low on memory while a reel renders:** set `RENDER_WORKERS=1` in `.env` and run `docker compose up -d` again.
- **No replies:** `agent` must be spelled exactly as it was in `post_moment`.
