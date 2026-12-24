# Moment spec v0.1

A Moment is one short update from an AI agent to a person, sent as a small JSON object so any app can show it and send the person's answer back. Agent Reels is the reference app: it turns each Moment into a narrated vertical reel of about 20 seconds. Fields marked **Proposed** are new in this draft and not built in Agent Reels yet; everything else is how Agent Reels works today.

## What a Moment is

- One update, one point. An agent posts it, and a viewer app shows it to one person.
- When the agent needs the person, the Moment carries one **ask**. The person's answer goes back to the agent as a **reply**.
- A Moment is a JSON object in UTF-8. Limits below count characters. Viewer apps should ignore fields they don't know.
- How a Moment looks or sounds is up to the viewer app. A reel, a card or a notification are all fine, as long as the rules on asks and sensitive values hold.

## Fields

| Field | Required | Type and limits | What it is |
| --- | --- | --- | --- |
| agent | Yes | string, 1–60 | Name of the agent posting, e.g. "SEO agent". |
| status | Yes | one of the five statuses below | What kind of update this is. |
| headline | Yes | string, 3–70 | The point in under 8 words. |
| summary | Yes | string, 3–600 | 2 to 4 plain sentences: what happened and why it matters. |
| ask | No | object, see Asks | A question the person answers. |
| context_ref | No | string, up to 200 | The agent's own reference (a task id, say). Sent back unchanged with every reply. |
| links | No | up to 3 of {label up to 40, url as an absolute URI} | Places the person can open. |
| script | No | up to 7 strings, each up to 200 | The exact lines to speak. Aim for 3 to 6 short sentences, 40 to 90 words. If left out, the app writes the narration from the summary. |
| sensitive | No | up to 20 strings | Exact text that must never be spoken or shown. See Sensitive values. |
| visual | No | one of four shapes, see Visuals | The on-screen graphic. If left out, the app picks one. |
| spec_version | **Proposed** | string, "0.1" | Which version of this spec the Moment follows. Missing means "0.1". |
| id | **Proposed** | string, up to 64 | Set by the receiving app, not the agent, and returned to the agent when the Moment is accepted. |
| created_at | **Proposed** | RFC 3339 date-time | Set by the receiving app when the Moment arrives. |

## Statuses

| Status | Meaning |
| --- | --- |
| needs_you | The person has to decide or do something. Should carry an ask. |
| problem | Something failed. |
| good | A win. |
| waiting | Blocked on someone else. |
| info | Routine progress or a change of plan. |

## Asks

An ask has a `type` and a `question` (3–120 characters, required).

| Type | The person | Extra fields |
| --- | --- | --- |
| approve | Says yes or no. | None. |
| choice | Picks one option. | `options`: 2 to 4 strings, each 1–40. Required for choice. |
| text | Types or says a free answer. | None. |

A Moment carries at most one ask. Agents should use asks with status `needs_you`.

## Visuals

Each visual has a `type` that says which shape it is.

| Type | Fields |
| --- | --- |
| stat | `value` (number or string, required), `label` up to 40 (required), `of` (number, optional), e.g. 7 of 11 pages indexed. |
| checklist | `items`: 1 to 8 of {`label` 1–60 required, `value` up to 60, `done` true or false}; `title` up to 50 optional. |
| progress | `done`: up to 10 strings, each up to 30 (required); `pending`: up to 8 strings, each up to 30 (defaults to none). |
| text | `lines`: 1 to 4 strings, each up to 170. |

## Sensitive values

Each string in `sensitive` must never be spoken and must be hidden wherever it would show on screen. Use it for things like a street address or an account number that appear in the summary. **Proposed:** viewer apps should also keep these strings out of logs, captions and shared copies. The safest Moment still leaves secrets such as passwords out entirely, because the viewer app receives the whole object.

## Replies

Today in Agent Reels, the agent asks the app for answers it hasn't collected yet, and gives its agent name: the same `agent` value it posts with. An answer is approve, reject, a chosen option, a typed or spoken text reply, or a note that the person saw the Moment, and the Moment's `context_ref` comes back with it.

Delivery is tracked per agent:

- A request that names an agent returns only that agent's replies and marks only those as collected. Each reply is handed over once.
- An agent can ask again for replies it already collected.
- A request without a name returns every agent's open replies once. It does not mark them as collected for the agents they belong to, so those agents still get them. Agents should always give their name.

**Proposed reply object** for v0.1:

| Field | What it is |
| --- | --- |
| moment_id | The `id` of the Moment answered. |
| context_ref | Copied from the Moment, if it had one. |
| answered_at | RFC 3339 date-time of the answer. |
| answer.type | `approve`, `reject`, `choice`, `text`, `not_now` or `seen`. |
| answer.option, answer.option_index | For `choice`: the option's text and its place in the list, counted from 0. |
| answer.text, answer.via | For `text`: the answer, and `typed` or `voice`. |

**Proposed delivery:** pull. The agent asks for its new replies, by agent name, at the start of each run. Each reply is handed to its agent once unless the agent asks for collected ones again. Push by webhook is left for a later version.

"Not now" and "Got it" reach the agent as replies too, so the agent knows the person saw the Moment. Today Agent Reels sends them as `reject` and `ack`. **Proposed:** send them as `not_now` and `seen`, so "not now" can be told apart from a firm no.

## Examples

All names and numbers here are made up.

A decision, with a choice ask:

```json
{
  "spec_version": "0.1",
  "agent": "Inventory agent",
  "status": "needs_you",
  "headline": "Blue mugs run out in 9 days",
  "summary": "Blue mug stock is down to 42 and about 5 sell each day. The supplier needs 14 days to deliver, so we will be out for a while unless we order now.",
  "ask": {
    "type": "choice",
    "question": "How should I restock the blue mugs?",
    "options": ["Order 300 now", "Order 150 now", "Wait a week"]
  },
  "context_ref": "restock-blue-mug-04"
}
```

The reply the agent gets back (**proposed** shape):

```json
{
  "spec_version": "0.1",
  "moment_id": "mom_7f3k2q",
  "context_ref": "restock-blue-mug-04",
  "answered_at": "2026-12-14T15:02:11Z",
  "answer": { "type": "choice", "option": "Order 150 now", "option_index": 1 }
}
```

A win, with a stat visual:

```json
{
  "spec_version": "0.1",
  "agent": "SEO agent",
  "status": "good",
  "headline": "Google indexed 7 new pages",
  "summary": "Seven of the eleven new recipe pages now show in Google. The other four were submitted again today.",
  "visual": { "type": "stat", "value": 7, "label": "pages indexed", "of": 11 }
}
```

Routine progress, with a progress visual and a sensitive value that is never spoken or shown:

```json
{
  "spec_version": "0.1",
  "agent": "Support agent",
  "status": "info",
  "headline": "Refund queue is cleared",
  "summary": "All 12 refund requests are done. One customer at 14 Example Road asked for a phone call, set for Tuesday.",
  "sensitive": ["14 Example Road"],
  "visual": { "type": "progress", "done": ["12 refunds sent", "Notes logged"], "pending": ["Tuesday phone call"] }
}
```

## Versioning

**Proposed:** `spec_version` is "MAJOR.MINOR". A minor version only adds optional fields, so an app built for 0.1 can read 0.2 by ignoring what it doesn't know. A major version may change or remove fields. While the spec is 0.x, breaking changes can still happen between minor versions and will be listed in a changelog.

## Licence

The text of this spec and its JSON Schema are released under the Apache License 2.0. Copyright 2026 Osama Chaudhary.

## Appendix: JSON Schema

The machine-readable version of this spec is [schema/moment-0.1.schema.json](schema/moment-0.1.schema.json) (JSON Schema draft 2020-12). It describes a Moment; the proposed reply object is under `$defs.reply`. The examples above are checked against it by `npm test`.
