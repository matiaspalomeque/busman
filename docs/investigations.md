# Investigating messages and comparing environments

## Search loaded messages

After **Browse**, open **Advanced filters**. The four text fields narrow the loaded messages together using case-insensitive substring matching. Add up to 12 conditions and choose **All conditions (AND)** or **Any condition (OR)**. Both modes keep the text filters in effect.

| To find | Field | Key or path | Operator | Value |
|---|---|---|---|---|
| An application property, including dots in its name | App property | `tenant.name` | Equals | `Blue` |
| A nested JSON field | JSON field | `order.lines[0].id` | Equals | `1042` |
| A literal dot in a JSON key | JSON field | `/customer.name` | Exists | |
| Repeat deliveries | Delivery count | | Greater than | `3` |
| A missing identifier | Correlation Id | | Missing | |

Property names, JSON keys and exact values are case-sensitive. **Contains** ignores case. Greater and less than compare numeric values. **Exists** includes explicit JSON nulls. JSON paths support array indices and JSON Pointer syntax. Binary bodies have no JSON fields.

**Apply filters** updates the grid. **Load More** keeps the conditions and checks newly loaded messages. A new **Browse** or a different entity starts with a clean search. Selecting a reason in **Insights** shows only dead-letter messages with that exact reason. The unnamed group includes absent and empty reasons.

**Export matches** writes every matching loaded row in the current sort order, including other pages. **Export JSON** writes the original full loaded set. Both files contain message bodies and properties. Review the destination before exporting. Grid filters do not limit bulk operations. Check the selection in the recovery preview before starting recovery.

## Trace a Correlation ID

Open **Trace ID** in the toolbar or from a message with a Correlation ID. Check the active profile, enter the exact case-sensitive ID, and choose Normal, DLQ or Both. The optional name filter matches part of a queue name or a `topic/subscription` path, ignoring case. **Search** lists the namespace and peeks each requested source independently.

The trace samples the first 50 matching queues and subscriptions in name order. Each source allows 1–500 messages, initially 50. A search inspects up to 5,000 messages and retains up to 500 matches or 64 MiB of serialized records. Count and page-size notices identify sources that may contain additional messages. Narrow the name filter or increase the per-source count to examine a different sample.

Results show enqueue time, oldest first. Missing timestamps appear last. Select **A** and **B** to compare message metadata and bodies. Changed metadata is highlighted. Binary bodies display as Base64. A matching ID establishes a shared identifier. Queue contents alone cannot reconstruct already consumed messages or prove successful processing.

## Reuse a search

In **Advanced filters** or **Trace ID**, enter a name and choose **Save search**. Choosing an entry in **Saved searches** loads its criteria for review. Apply the filters or run the search to see current results. **Remove** deletes the selected search.

Searches are local to this device, saved profile and tool. Only the name and criteria are saved, including any typed values and IDs, in plain text. Keep sensitive data out of saved searches. Results and message bodies are never saved automatically. Deleting the profile also clears its saved searches.

## Compare environments

Open **Compare**, select two profiles and optionally narrow the entity name. The active connection stays unchanged. Busman compares the first 50 matching entities by name across both lists and displays up to 500 differences.

- Queues are paired by case-insensitive name. Topics and subscriptions use exact names. Subscriptions include the topic in their identity.
- For shared queues and subscriptions the comparison includes TTL, sessions, delivery limit, forwarding destinations, lock duration, expiration handling, status, auto-delete and other available configuration. Runtime counters and timestamps are excluded.
- Shared topics are compared by TTL, size limits, duplicate detection and its time window, partitioning, batching, ordering, status and auto-delete.
- Subscription rules are paired by name and compared by filter, action and parameters. Parameter order is ignored. Expression text is compared literally.

## Limits and interruptions

Both tools use read-only requests. **Stop** prevents further requests, preserves available results and requests cancellation of any pending peek. Management reads already in flight can finish in the background. Closing the dialog discards its results. Changing profiles or editing a connection also closes the investigation and discards late responses.

Expand partial-result notices to see which reads failed. Unreadable settings and rules are skipped independently. If a namespace cannot be listed, the comparison stops before reporting missing entities. A search with zero matches or differences covers only the data successfully read within the displayed limits.
