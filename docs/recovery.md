# Selective DLQ recovery

Use **Recover DLQ messages** to resend specific dead-lettered messages after correcting the cause of failure. The trial sends real messages and retires originals as the broker acknowledges the transfers.

## Choose and review

1. Browse a queue or topic subscription. Choose a reason in **Insights** to replace the grid filters with that exact DLQ reason, or filter the loaded messages in the grid. Empty and missing reasons share a group.
2. Choose **Recover DLQ messages**. Select individual rows or **Select all loaded matches** across grid pages. The selection includes only regular DLQ messages with valid sequence numbers. Active messages, transfer dead letters and duplicate sequences are excluded. The [browse limits](operations.md) still apply.
3. Preview the exact list, ordered by sequence number. For a queue, the destination is its active queue. For a subscription, the destination is the parent topic. Every matching subscription can receive a copy. The displayed subscriptions come from the loaded entity list and do not predict rule matches.
4. Send the first five selected messages, or choose a different trial size. If fewer messages are selected, only those are sent. The worker validates the complete batch before starting and enforces 1–5,000 targets and 1–100 messages per second. This is a ceiling. Individual lookups and confirmations can lower throughput.
5. Inspect the trial result. **Check for returns** peeks at a bounded page of the original DLQ without changing the selection or grid. Continue explicitly to send the remaining selection at the chosen rate. Each phase has its own start button, including when operation confirmations are off. Read-only profiles cannot recover messages.

Each phase has its own run ID and **Event Log** entry. The selection stays local to the open dialog. Newly loaded rows cannot join it. Changing the connection or source invalidates the preview. Closing after the trial discards the pending selection.

## Lookup and settlement

The worker looks up each selected sequence in the original DLQ and checks the message and session IDs when supplied. It uses the single-message replay path, including the destination duplicate-detection check. If duplicate detection requires a new message ID, the original is kept in `BusmanOriginalMessageId`.

A lookup can temporarily lock other messages and release them during cleanup. The preview shows the effective per-target limit from `SINGLE_MSG_SCAN_BUDGET`, defaulting to 500 and bounded to 50–500. A changed limit invalidates the batch. A message visible through Browse may still be locked or beyond the receive limit. A confirmed deferred message is requested directly by sequence number. If the worker cannot verify a previously deferred or scheduled message, it stops before scanning active messages.

**Stop** interrupts scheduling and waits for in-flight confirmations. The first lookup, identity, send, settlement or cleanup error also ends the phase. Only acknowledged removals leave the loaded grid. Continuing is available only after a fully confirmed trial. After a stop, failure or uncertain result, check the source and destination before selecting again. Follow the [reconciliation procedure](operations.md#interpreting-results) for unknown outcomes.

## Read the result

- **Accepted** counts destination acknowledgments.
- **Removed from DLQ** counts confirmed source completions.
- **Pending removal** includes unattempted rows and any row without a confirmed removal. Sending it again can duplicate delivery if the destination already accepted it.
- **Returns observed** counts distinct returned sequence numbers per phase. A matching `BusmanReplayRunId` must be seen on the same connection and source DLQ through the optional check, Browse or Load More. A return preserves the original operation status, including partial and uncertain outcomes.

The optional check reads at most the displayed limit and can return fewer records due to page limits. Other subscriptions, stripped markers and messages outside observed results can hide returns. Neither broker acceptance nor an absence of observed returns establishes successful consumer processing. Busman never automatically retries an uncertain batch.

The local journal retains the route, limits, phase, counts and observed return metadata. It omits the selected message bodies and target list. Export the Event Log when you need a durable incident record.
