# Message operations and recovery

Browse is non-destructive. It loads a local view; filters search only those loaded messages. The view retains at most 5,000 messages and 64 MiB of serialized payload. Actual process memory can be higher because parsed objects, rendering, and search text also occupy memory. A visible notice identifies truncated results. Clear releases the loaded view. Cursors advance only through retained messages.

Browse sizes pages using the encoded records, including escaped JSON text. A page can return fewer messages than requested when it reaches 32 MiB. The grid identifies the interrupted sources. In **Both** mode, **Load More** resumes the last interrupted source first, using each source’s own sequence cursor. A single larger record can occupy its own page up to the 64 MiB limit.

Move captures the connection and source when its dialog opens, starts from the explorer's Normal/DLQ/Both selection, and shows its destination and bulk scope. Changing connections disables the captured dialog. Bulk operations consume all available messages until the source has been idle for the configured receive interval; the browse count and grid filters do not limit them. Drain / delete messages permanently removes source messages.

## Copy, resend and recover

**Send a copy** opens the editor for active messages. The context menu also supports creating a copy. Busman keeps the original and removes the reserved `BusmanReplayRunId` marker from manual copies and legacy templates. Other application properties remain available. UTF-8 messages carry `bodyEncoding: "utf8"`. Invalid UTF-8 bytes use `bodyEncoding: "base64"` and strict padded Base64. The editor, templates and exports preserve this distinction.

**Resend and remove original** and DLQ replay send first and complete the original after broker acceptance. Busman previews the actual destination and reads the worker's effective `SINGLE_MSG_SCAN_BUDGET` (50–500 messages, default 500). A sequence number identifies a message, not its position in the receiver. Searching can lock and release other messages. Releasing [active messages increments their delivery count](https://learn.microsoft.com/en-us/azure/service-bus-messaging/service-bus-dead-letter-queues#maximum-delivery-count), which can lead to dead-lettering. Deferred messages use direct sequence-number retrieval. A failed lookup of a known deferred or scheduled message stops the operation.

A subscription replay sends to the parent topic. [Matching subscriptions can each receive a copy](https://learn.microsoft.com/en-us/azure/service-bus-messaging/service-bus-queues-topics-subscriptions#subscription-filters). Bulk actions apply to the entire source. Use [selective DLQ recovery](recovery.md) to preview matching loaded messages and separate a trial from the remaining selection.

## Lifecycle

1. The frontend registers listeners, records metadata, and locks conflicting operations before dispatch.
2. Rust resolves the captured connection's credentials and dispatches through worker protocol v3.
3. Go owns the cancellable run and emits a heartbeat every five seconds, including while waiting for a handler slot. Structured progress aggregates Normal and DLQ work.
4. Stop ends intake and scheduling of new work. Requests already sent to the broker retain their normal acknowledgment timeout. If a transfer's destination accepts a batch, Busman finishes removing that batch from the source before stopping. The interface stays locked until a terminal response or event arrives. A rejected stop is visible and does not pretend the run stopped.
5. The command response and completion event each carry terminal acknowledgment. Either can finish the frontend lifecycle. After 90 seconds without updates, the interface reports unknown observation and retains the lock. There is no absolute duration limit on healthy transfers. Single-message ownership and Stop controls remain available after navigation; the same message cannot be submitted twice while its first operation is pending.

For manual sends, the UI sets a single deadline 60 seconds after the click. The worker limits that deadline using `MAX_WAIT_TIME_IN_MS`, including slot wait and queue validation. Stop prevents dispatch while preserving time to receive a broker acknowledgment for a send already in progress. The host and UI allow extra time for closing resources and relaying the result. Validation failures before sending can be corrected. Missing confirmation after dispatch produces **Outcome unknown**. Check the MessageId at the destination and the RunId in Event Log before choosing to retry.

During Receive, Replay, Move, Republish and selective recovery, the status tray shows confirmed totals. Pending acknowledgments do not produce temporary reconciliation warnings. Source breakdowns and any remaining unconfirmed work appear with the final result. Stop shows **Stopping…** until acknowledged, followed by **Stopped** or **Stopped · review needed**. Technical cancellation details can be expanded when needed.

The tray and single-message Stop controls remain available in Insights. Bulk results remain visible until dismissed or replaced by a new bulk operation, including operations that finish immediately. Closing a result does not remove it from Event Log or mark an unknown outcome reviewed.

Per-call broker timeouts and worker process/framing failures are separate from frontend observation. A worker transport failure or unconfirmed broker acknowledgment is an unknown outcome, not a confirmed failure with zero effects.

## Interpreting results

| Result field | Meaning |
|---|---|
| Confirmed sent | The destination acknowledged acceptance |
| Removed | The source acknowledged completion |
| Unconfirmed sends | Upper bound on sends whose acceptance was not confirmed |
| Unconfirmed removals | Upper bound on the received batch whose removal was not confirmed |
| Sources | Separate Normal/DLQ totals, summed for the whole run |

These are not exactly-once guarantees. Destination acceptance can succeed before source completion fails. Unconfirmed removals count only requests actually dispatched without a successful acknowledgment; queued removals skipped by Stop do not count as uncertain. A confirmed destination send whose source was not removed also needs reconciliation. A stop with unresolved work shows **Stopped · review needed** and retains an unknown outcome in the journal. A normal stop with all dispatched work acknowledged shows **Stopped**. [Azure settlement behavior](https://learn.microsoft.com/en-us/azure/service-bus-messaging/message-transfers-locks-settlement) explains why completing work and receiving its acknowledgment are distinct.

Event Log uses a 500-entry, 30-day rotation policy for local metadata. Running writes and unreviewed unknown outcomes take priority over completed records and never expire automatically. A restart converts interrupted writes to unknown outcomes and allows interrupted Browse requests to be retried. It includes captured scope, progress checkpoints at most every five seconds, and terminal counts, excludes message bodies, credentials, raw request parameters, and free-form error text, and can be exported as JSON. A save failure is visible. Local history can be lost if application storage is cleared; export it when needed for an incident.

### Messages that return after a resend

Single-message resends record delivery separately from processing. A successful resend shows **Resent**, with processing still unverified. When Browse or Load More observes that attempt back in the dead-letter queue, its history entry and message details show **Resent successfully, but processing failed again**. The collapsed Event Log also exposes the return. The original send result remains successful, and the observation time and returned sequence number are retained with the operation history.

Detection applies to new single-message replay attempts and each phase of selective recovery. A campaign records each distinct returned sequence number observed for that phase. The worker writes the attempt's identifier to the `BusmanReplayRunId` application property, replacing any earlier attempt's marker. The marker must survive processing. Detection requires the matching local history entry, the same saved connection and source queue or subscription, and an observed dead-letter message. Bulk replay and Send a copy are not tracked. Queue-count refreshes do not inspect message content. Messages outside the browsed results, stripped markers, expired history, and older resends cannot be confirmed by this feature; absence never proves successful processing. No automatic retry is performed.

A checkpoint is the last observed count, not a final total. Work after that observation may be missing. An interrupted journal entry is restored as **Outcome unknown**. Inspect the source and destination using message IDs, sequence numbers, and application context before retrying. Mark **I checked the broker** in Event Log only after that review; the original unknown outcome remains recorded with the review time. New destructive message operations against that connection remain blocked until acknowledgment. Busman never automatically resends or resumes an uncertain batch.

If both completion transports are lost, try Stop. If the worker can no longer acknowledge the run, export the history, close and reopen Busman, then reconcile the restored unknown entry. Restarting is not proof of what happened at the broker.
