<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Busman logo" width="256" />
</p>

# Busman

A desktop client for managing Azure Service Bus queues and topics.

Browse messages, inspect payloads, send test messages, move dead letters back to their queues, and drain queues — all from a native desktop window without writing any code or using the Azure Portal.

The screenshots use synthetic data from a fictional bookshop.

![Busman Explorer showing active and dead-lettered messages in orders.incoming and the JSON body of order-8145](docs/screenshots/explorer.png)

---

## Platforms

| Platform | Architecture | Format |
|----------|-------------|--------|
| Windows  | x64 | `.msi` installer / portable `.exe` |
| macOS    | Apple Silicon (M1/M2+) | `.dmg` |
| Linux    | x64 | `.AppImage` |

---

## Development and operations

See [development setup](docs/development.md), [operation results and recovery](docs/operations.md), [troubleshooting](docs/troubleshooting.md), and [release validation](docs/release-validation.md).

For incident response, start with [selective DLQ recovery](docs/recovery.md) or [saved searches, correlation tracing and environment comparison](docs/investigations.md). See [connection profiles](docs/authentication.md) for Microsoft Entra ID, SAS and read-only access.

## Getting Started

1. Download the installer for your platform from the [Releases page](https://github.com/matiaspalomeque/busman/releases).
2. Install and open Busman (see [Running on macOS](#running-on-macos) if the app is blocked).
3. Click the **settings icon** (top-right) to open **Manage Connections**.
4. Name the profile. Choose a SAS connection string or Microsoft Entra ID with Azure CLI and a public namespace.
5. Use **Test Connection** to verify the connection string is valid before saving.
6. Set the connection as active — the sidebar will populate with your queues and topics.

---

## Running on macOS

Busman is not signed with an Apple Developer certificate, so macOS Gatekeeper will block it the first time you try to open it. Here's how to run it:

### Option 1 — Right-click to open (recommended)

1. Open **Finder** and navigate to the **Applications** folder (or wherever you dragged the app from the `.dmg`).
2. **Right-click** (or Control-click) on **Busman.app**.
3. Select **Open** from the context menu.
4. A dialog will warn that the app is from an unidentified developer. Click **Open**.
5. You only need to do this once — after that, Busman opens normally.

### Option 2 — System Settings

1. Try to open Busman normally (double-click). macOS will block it.
2. Go to **System Settings → Privacy & Security**.
3. Scroll down to the **Security** section. You will see a message saying Busman was blocked.
4. Click **Open Anyway** and confirm.

### Option 3 — Terminal

If the options above don't work, you can remove the quarantine flag manually:

```bash
xattr -d com.apple.quarantine /Applications/Busman.app
```

Then open the app normally.

---

## Features

### Connection Profiles

Save multiple named connections and switch between them at any time. Connections are stored locally on your machine and sorted alphabetically for quick access. You can set one as the active connection, which is used for all operations.

Use **Test Connection** to check that the profile can list entities. Enable **Read-only** to keep browse and inspection available while blocking mutations in Busman. The **Production** tag displays a persistent warning. Operations such as Replay and Drain use a simple confirmation without asking you to retype the entity name. Turn off **Settings → Operations → Confirm operations** to skip confirmation prompts across all connections. This also makes destructive actions such as deleting a queue immediate, even in production.

The connections panel groups profiles by environment. The search bar filters profiles by name across groups.

### Export & Import Connections

Back up your connections or share them with teammates using **Export** and **Import**. Exported files are encrypted so connection strings are not stored in plain text.

### Entity Browser

The left sidebar lists all **Queues** and **Topics** (with their subscriptions) in the connected namespace. Each entity shows its **active and dead-letter message counts** so you can spot backlogs at a glance. Use the filter box to search by name. Expand a topic to see its subscriptions. Select a queue or subscription to inspect it.

When **trend lines** are enabled in settings, a small sparkline next to each entity visualises how its message count has changed over recent auto-refresh cycles — making it easy to see queues that are growing or draining.

### Pin Entities

Click the star beside a queue or subscription to keep it at the top of the list. Pinned items remain visible regardless of filtering or sorting. Unpin them the same way.

### Create & Delete Entities

You can create new **queues**, **topics**, and **subscriptions** directly from Busman without switching to the Azure Portal. You can also delete existing entities — a confirmation dialog appears by default.

### Subscription Rules

Select a subscription, then open **More → Manage Rules** to view, create, edit, and delete its filter rules. Busman supports **SQL filters**, **correlation filters**, and **True/False (pass-all/pass-none)** rule types. Each rule is validated before saving.

### DLQ Alert Thresholds

Configure a dead-letter count threshold for any entity. When the DLQ message count exceeds the threshold, Busman sends a **desktop notification** so you can react before dead letters pile up.

### Browse Messages

Select an entity and click **Browse** to peek at messages without removing them. Choose how many messages to load (up to 5,000) and which source to read from:

| Mode | What it shows |
|------|--------------|
| **Normal** | Messages in the main queue |
| **DLQ** | Messages in the Dead Letter Queue |
| **Both** | Messages from both sources combined |

Click **Load More** to append the next batch of messages from where the last browse left off.

### Inspect a Message

Click any row in the message grid to open its details in the right panel. You can see:

- Message ID, Sequence Number
- Enqueue time and expiry
- Subject, Content-Type, Correlation ID
- Dead letter reason and description (when applicable)
- Application Properties (custom key/value metadata)
- Full message body (JSON is automatically pretty-printed)

![Failure tab showing that order-8142 was dead-lettered because SKU BK-618 is missing from the catalog](docs/screenshots/dead-letter.png)

### Send a Message

Click **Send** to open the send dialog. Fill in the message body and content type. Expand **Advanced properties** to set:

- Subject, Correlation ID, Session ID
- Message ID (or generate a UUID automatically)
- Scheduled Enqueue Time — deliver the message at a future time
- Custom Application Properties (arbitrary key/value pairs)

### Message Templates

Save frequently-used message payloads as named templates directly from the Send dialog. Click **Save as template** to store the current body and properties locally. Loading a template keeps the destination currently shown in Send, including when loading an older template.

### Move Messages

Open **More → Move** to transfer all messages from one queue to another. Choose the mode (Normal, DLQ, or Both). Both queues belong to the active namespace. Normal and Both reject the source queue as a destination, including names that differ only in case. This operation is **irreversible** — messages are consumed from the source and re-published to the destination.

### Replay Dead Letters

Open **More → Replay** to move all DLQ messages from a queue back into the same queue's main channel. To limit the action to specific loaded messages, choose **Recover DLQ messages**, preview the selection and run a trial before deciding whether to send the rest.

### Receive (Drain)

Open **More → Drain / delete messages** to discard messages from the selected source. Useful for clearing test data. **This cannot be undone.** By default, Busman asks for confirmation before draining messages.

### Resend a Message

For active messages, **Send a copy** opens the editor without consuming the original. For a replacement, **Resend and remove original** previews the route and lookup limit. Confirm only after reviewing the impact on other deliveries. A subscription replay publishes to the parent topic. For a DLQ message, **Resend this message** opens the same preview.

The editor and JSON exports preserve binary bodies using Base64. An uncertain send displays the MessageId for reconciliation in Event Log. Review the destination before retrying.

### Message Insights

After browsing, click **Insights** in the toolbar to open the Message Insights panel. It analyses all currently loaded messages and surfaces:

- **Summary stats** — total count, DLQ vs normal split, unique correlation IDs
- **Actionable findings** — duplicate message IDs, empty bodies, expired messages, missing correlation IDs
- **Error distribution** — select a reason to open the exact matching DLQ messages in the grid
- **Time distribution** — hour-of-day heatmap showing when messages were enqueued
- **JSON schema** — inferred schema across all message bodies

![Message Insights showing 36 active orders, 12 dead letters grouped by reason, and hourly message volume](docs/screenshots/message-insights.png)

### Export Messages as JSON

After browsing, click **Export JSON** in the message grid to save all currently loaded messages to a file on your machine.

### Event Log

Every operation (Browse, Send, Move, Receive, Replay) is recorded in the Event Log at the bottom of the screen with its timestamp, target entity, and outcome (OK, Error, or Stopped). Use this to audit what ran and when.

### Auto-Updates

Busman checks for new releases on startup. When an update is available, you will be prompted to install it. On Windows portable builds, a link to the releases page is shown instead.

---

## Interface

- **Dark / Light mode** — choose a theme in **Settings → Appearance**.
- **Language** — choose **English** or **Español** in **Settings → Appearance**.
- **Resizable panels** — drag the sidebar and properties panel edges to resize them. Your preferred widths are saved automatically.
- **Window state** — Busman remembers its size and position between sessions.
- **Stop** — any long-running operation (Move, Receive, Replay) can be cancelled mid-flight with the **Stop** button in the operation status tray.

---

## Requirements

- An Azure Service Bus namespace and a valid connection string.
  You can find your connection string in the Azure Portal under your Service Bus namespace → **Shared access policies**.

---

## Security & Privacy

Busman runs entirely on your local machine. Connection strings and custom environment variables are encrypted with AES-256-GCM in local application storage; the single random encryption key is kept in the operating system credential store. Credentials are never sent to an external server, and all Service Bus communication goes directly from your machine to Azure.
