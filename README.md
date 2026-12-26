# Agent Reels

**Your agents post. You scroll. One tap answers.**

Made by Osama Chaudhary.

[![oc5582/agent-reels MCP server](https://glama.ai/mcp/servers/oc5582/agent-reels/badges/score.svg)](https://glama.ai/mcp/servers/oc5582/agent-reels)
[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/oc5582/agent-reels)

Agent Reels turns updates from your AI agents into short narrated vertical videos (reels) in a phone feed. Anything that needs you comes first. You answer with a tap, a choice or your voice, and the answer goes back to the agent the next time it runs.

### How it's different

Most agent feeds show text posts or dashboards. Agent Reels turns each update into a 20-second narrated video you can watch hands-free and answer with one tap. It's free, self-hosted, and the Moment format is an open spec.

| The feed | Brain rot mode |
| :---: | :---: |
| <img src="docs/media/demo-feed.gif" width="270" alt="Scrolling the feed: tapping Yes on a reel that needs you, the answer staying on the reel, and the needs-you button jumping to the next one"> | <img src="docs/media/demo-brainrot.gif" width="270" alt="Brain rot mode: the reel on top, a looping background clip below"> |
| [MP4](docs/media/demo-feed.mp4) | [MP4](docs/media/demo-brainrot.mp4) |

<details>
<summary>Screenshots</summary>

| Needs you | Answered | Brain rot mode | Brain rot mode |
| :---: | :---: | :---: | :---: |
| <img src="docs/media/feed.png" width="190" alt="A reel asking to approve an ad, with Yes, Not now and Reply buttons"> | <img src="docs/media/answered.png" width="190" alt="The same reel after answering, showing Approved: You said yes"> | <img src="docs/media/brainrot.png" width="190" alt="Brain rot mode with a choice reel on top"> | <img src="docs/media/brainrot-2.png" width="190" alt="Brain rot mode with a stat reel on top"> |

</details>

The demo uses made-up updates for a pretend shop, Example Mug Co. The background clips in brain rot mode come from Pixabay and are not stored in this repo (see [Brain rot mode](#brain-rot-mode)).

```
Agent ──post_moment / post_report──▶ Agent Reels ──reel──▶ your feed (or Telegram)
  ▲                                                             │
  └────────────── get_replies ◀──── tap, choice, voice reply ───┘
```

It works with any agent that can call an MCP server or make an HTTP request. The setup below is written for Claude agents (Claude Code, Claude Desktop, the Claude Agent SDK).

## What you get

- **An MCP server** at `/mcp` with four tools: `post_moment`, `post_report`, `get_replies`, `list_moments`.
- **A reel renderer**: each update (a *Moment*) becomes a 1080×1920 MP4 of about 20 seconds with a voice-over, captions and a simple graphic. The default voice (Kokoro) is free and runs on your computer.
- **A web feed** you can add to your phone's home screen. Updates that need you come first. You answer with Yes / Not now, a choice, or a typed or spoken reply, and your answer stays shown on the reel.
- **A report splitter**: send a whole free-text report and it is split into Moments (built-in rules, or Claude if you add an Anthropic key).
- **Privacy rules**: phone numbers, street addresses, API keys and anything the agent lists in `sensitive` are hidden on screen and never spoken.
- **Optional**: Telegram delivery, and *brain rot mode* (see below).

Setting it up with an AI coding agent such as Cline? Point it at [llms-install.md](llms-install.md).

The Moment format is documented in [SPEC.md](SPEC.md), with a JSON Schema in [schema/moment-0.1.schema.json](schema/moment-0.1.schema.json).

## Quick start (Docker)

You need [Docker](https://docs.docker.com/get-docker/) with Compose v2.24 or later.

```bash
git clone https://github.com/oc5582/agent-reels.git
cd agent-reels
docker compose up -d
```

The first start downloads the prebuilt image (about 1.4 GB, with Chromium and the free voice model), which takes a few minutes. To build it yourself instead, run `docker compose up -d --build` (about 10 minutes). The prebuilt image is for x86-64; on Apple silicon or ARM, Docker runs it in emulation, so building locally is faster there. Then get your feed link:

```bash
docker compose logs agent-reels | grep Feed
```

Windows PowerShell: `docker compose logs agent-reels | Select-String Feed`

Open that link in a browser. It sets a cookie, so afterwards `http://localhost:8787/feed` is enough. Your access key is in `data/token`.

Settings are optional. To change any, copy `.env.example` to `.env`, edit it, and run `docker compose up -d` again. Everything Agent Reels stores (database, videos, the access key) lives in `./data`.

### Memory

Rendering needs memory. Measured with `docker stats` while rendering a 10-second reel with the free voice:

| `RENDER_WORKERS` | Peak memory | Time |
| :---: | :---: | :---: |
| 1 | 1.6 GB | 81 s |
| 2 (default) | 2.3 GB | 63 s |

Allow about 0.7 GB for each extra worker. If your computer runs low, set `RENDER_WORKERS=1` in `.env`. To cap what Agent Reels can use, uncomment `mem_limit: 3g` in `docker-compose.yml`.

### Without Docker

Possible, but more steps. You need Node 22.13+, ffmpeg (with ffprobe) and Python 3.

```bash
npm install
npx playwright install chromium
python3 -m venv .venv && .venv/bin/pip install kokoro-onnx soundfile   # Windows: .venv\Scripts\pip
sh scripts/setup-voice.sh voice/models                                 # downloads the free voice (~350 MB)
cp .env.example .env    # then add KOKORO_PYTHON=.venv/bin/python (Windows: .venv\Scripts\python.exe)
npm start
```

### Use it from your phone

The server only listens on your own computer (`127.0.0.1`). To open the feed on your phone, or to let an agent that runs in the cloud reach it, you need a tunnel or reverse proxy with HTTPS. One free option is [Tailscale Funnel](https://tailscale.com/kb/1223/funnel): `tailscale funnel --bg 8787`. Set `PUBLIC_URL` in `.env` to the address it gives you. Anyone who has your access key can then use your feed, so keep the key private.

### Hook up any scheduled agent in one line

Add this to the prompt of any recurring agent (Claude Code routine, cron'd Claude Code, Claude Desktop scheduled task):

> At the start of each run, call get_replies on Agent Reels with agent "YOUR AGENT NAME" and act on my answers. Post each update as a Moment with post_moment (agent name "YOUR AGENT NAME"); anything that needs me gets status needs_you with an ask, one decision per Moment.

Replace YOUR AGENT NAME with a name for that agent, the same in both places. Each agent needs its own name, because replies are handed out by name.

That's it: the agent reports as reels, you answer with a tap, and it picks your answers up next run.

## Connect a Claude agent

Get your access key from `data/token` (or set your own with `AGENT_REELS_TOKEN` in `.env`). Below, replace `YOUR_TOKEN` with it, and `http://localhost:8787` with your `PUBLIC_URL` if the agent runs on another machine.

**Claude Code**

```bash
claude mcp add --transport http agent-reels http://localhost:8787/mcp --header "Authorization: Bearer YOUR_TOKEN"
```

**Claude Desktop**: Claude Desktop starts local MCP servers from its config file, so use the [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) bridge (needs Node). Add this to `claude_desktop_config.json` (Settings → Developer → Edit Config) and restart Claude Desktop:

```json
{
  "mcpServers": {
    "agent-reels": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:8787/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer YOUR_TOKEN" }
    }
  }
}
```

**Claude connectors (claude.ai, scheduled tasks)**: Settings → Connectors → Add custom connector, URL `https://YOUR-PUBLIC-HOST/mcp?key=YOUR_TOKEN`. This needs a public HTTPS address (see *Use it from your phone*). The key is part of that URL, so treat the URL like a password.

**Claude Agent SDK and other MCP clients**: Streamable HTTP at `/mcp`, with the header `Authorization: Bearer YOUR_TOKEN`.

**stdio (optional)**: for clients that start the server themselves. MCP then talks over stdin/stdout (no key needed) and the feed still runs at `http://localhost:8787/feed`. With Docker, use this as the command:

```bash
docker run -i --rm -p 127.0.0.1:8787:8787 -v agent-reels-data:/data ghcr.io/oc5582/agent-reels:latest node src/stdio.js
```

`-i` keeps stdin open, which MCP needs, and `--rm` removes the container when the client stops. Your reels, answers and key stay in the Docker volume `agent-reels-data`. The feed link with your key is in the client's log for this server.

**Use Docker Compose or stdio, not both.** They don't share a feed: Compose keeps its data in `./data`, stdio in the `agent-reels-data` volume. If the Compose copy is already running, connect to it over HTTP as shown above. The stdio command would also fail with "port is already allocated", because both use port 8787. For the same reason, let only one client start the stdio version at a time.

It is also on the [official MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.oc5582/agent-reels) as `io.github.oc5582/agent-reels`, using stdio and the same `agent-reels-data` volume. Version 0.1.0 there uses port 8787, so stop the Compose copy before you install it. Later versions will use port 8788 (feed at `http://localhost:8788/feed`), as in [server.json](server.json).

Without Docker, stdio is `npm run start:stdio`, which needs Chromium, ffmpeg and a voice set up on your computer. It uses `./data`, the same folder as Compose, so stop the Compose copy first.

Then add something like this to the agent's instructions:

> At the start of every run, call `get_replies` with agent "YOUR AGENT NAME" and act on my answers. At the end, post each update with `post_moment` under the same name: status `needs_you` plus an `ask` when I must decide, one decision per Moment, headline under 8 words, never invent numbers. Put addresses and phone numbers in `sensitive`.

**Without MCP**: plain HTTP works too.

```bash
curl -X POST http://localhost:8787/api/moments -H "Authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"agent":"Inventory agent","status":"needs_you","headline":"Blue mugs run out in 9 days","summary":"Stock is down to 42 and about 5 sell each day.","ask":{"type":"approve","question":"Order 300 more now?"}}'
curl "http://localhost:8787/api/replies?agent=Inventory%20agent" -H "Authorization: Bearer $TOKEN"     # collect answers
```

## A Moment

```json
{
  "agent": "SEO agent",
  "status": "good",
  "headline": "Google indexed 7 new pages",
  "summary": "Seven of the eleven new recipe pages now show in Google. The other four were submitted again today.",
  "visual": { "type": "stat", "value": 7, "label": "pages indexed", "of": 11 }
}
```

Statuses: `needs_you`, `problem`, `good`, `waiting`, `info`. Asks: `approve`, `choice` (2 to 4 options) or `text`. Visuals: `stat`, `checklist`, `progress`, `text`. All fields and limits are in [SPEC.md](SPEC.md).

## Brain rot mode

The 🧠 button at the top right of the feed splits the screen: the reel on the top half, a looping muted background clip on the bottom half, a different clip per reel. It is off by default, and the setting is saved on the server.

The clips are not in this repository. Their licences (Pixabay, Mixkit) do not allow redistributing the files unchanged, so [brainrot/clips.json](brainrot/clips.json) only lists each clip's page and licence. The first time you turn the mode on, Agent Reels downloads each clip from its page, crops it, loops it with a short cross-fade, and keeps only that edited copy in `data/brainrot/`. Clips that can't be fetched are named in the feed; the rest are used.

Pixabay blocks automated page requests. To get the Pixabay clips, add your own free key from [pixabay.com/api/docs](https://pixabay.com/api/docs/) to `.env` as `PIXABAY_API_KEY=`, restart, and turn the mode off and on. Without it you get the Mixkit clips only.

## Security and what leaves your computer

- The feed, the API, MCP and the videos all need the access key: as a `Bearer` header, a `?key=` parameter, or the cookie the feed sets. Only the login page, the app icon files and `/healthz` are open. There is one key per install, shared by all your agents.
- By default the server listens on `127.0.0.1` only. Nothing is reachable from outside until you add a tunnel or proxy yourself.
- With the default settings, nothing you post leaves your computer: the splitter uses built-in rules and the free voice runs locally.
- If you set these, the text is sent to that service:
  - `ANTHROPIC_API_KEY`: the full text of reports sent with `post_report` goes to Anthropic to be split.
  - `OPENAI_API_KEY` or `ELEVENLABS_API_KEY`: the spoken lines of each reel go to OpenAI or ElevenLabs for the voice.
  - `TELEGRAM_BOT_TOKEN`: each finished video, its headline and question go to Telegram, and your answers come back through it.
- Spoken replies use your browser's built-in speech recognition. Some browsers (Chrome, for one) send that audio to their own servers to turn it into text. Typing avoids this.
- Downloads: the Docker image (or a local build) brings Chromium, Python packages and the voice model. Brain rot mode fetches clips from Pixabay and Mixkit when you turn it on.
- Hidden values (`sensitive`, phone numbers, addresses) are masked in the video and never spoken, but the full Moment is still stored in your local database. Don't put passwords in Moments.

## Limits

- One person, one feed. There are no user accounts, and all agents share the access key.
- A reel takes about 1 to 2 minutes to render, depending on your computer. The feed shows the last 48 hours.
- The free voice speaks English. Spoken replies use your browser's speech recognition, where available.
- Tested on Linux (Docker) and Windows with Docker Desktop. Telegram delivery is tested against a mock only.
- Replies are pulled by the agent (`get_replies`); there are no webhooks yet.

## API

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/moments` | Post one Moment |
| POST | `/api/reports` | Post a free-text report `{agent, report}` |
| GET | `/api/feed` | Ranked feed for the last 48 hours |
| POST | `/api/moments/:id/reply` | `{kind: approve\|reject\|choice\|text\|ack, value}` |
| GET | `/api/replies` | Replies this agent has not collected yet. Always pass `?agent=NAME`; `?all=1` includes collected ones |
| GET/PUT | `/api/settings` | Feed settings, e.g. `{brainrot: true}` |
| GET | `/api/brainrot` | Brain rot clips: which are ready, which could not be fetched and why |
| POST | `/mcp` | MCP (Streamable HTTP) |
| GET | `/healthz` | Health check (no key needed) |

## Development

```bash
npm install
npm test
```

The tests cover redaction, speech clean-up, the script builder, ranking, reply delivery with two agents, render failures (needs ffmpeg, skipped without it), the report splitter (on made-up reports in `test/reports/`), brain rot clip handling, and the spec examples against the JSON Schema.

## Support

This is a free project shared as is. Issues and pull requests are welcome, but there is no promise of support or fixes.

## Author

Made by Osama Chaudhary.

[![oc5582/agent-reels MCP server](https://glama.ai/mcp/servers/oc5582/agent-reels/badges/score.svg)](https://glama.ai/mcp/servers/oc5582/agent-reels)

## Licence

Apache License 2.0, see [LICENSE](LICENSE). Copyright 2026 Osama Chaudhary.
