# Development and validation

Busman uses React/TypeScript, a Tauri/Rust desktop bridge, and a Go Azure Service Bus worker. Keep credential ownership in Rust and broker receive/send/settlement ownership in Go.

CI pins Bun 1.3.14 and Go 1.26.12, with stable Rust (minimum declared version 1.90). Install the [Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/), then:

```sh
bun install --frozen-lockfile
bun run tauri dev
```

The development command builds the worker before opening the native app. `bun run dev` alone renders the frontend and does not supply a native command bridge. Do not interpret a browser fixture as proof of broker or credential-store behavior.

Run the relevant checks before a change is considered ready:

```sh
bun run build
bun run test:frontend
bun run build-sidecar
cd src-tauri
cargo fmt -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --locked
cd worker-go
gofmt -l .
go vet ./...
go test -race ./...
```

The Go integration suite is opt-in. Leave `BUSMAN_AZURE_INTEGRATION_CONNECTION_STRING` unset during ordinary tests. See [release validation](release-validation.md) before enabling it. Verify runs on pull requests, pushes to main and release workflow calls. It includes dependency audits. The isolated Azure integration workflow still requires manual dispatch.

### Count refresh benchmark

From `src-tauri/worker-go`, run `go test -run TestCountRefresh -bench BenchmarkCountRefresh -benchtime=3x`. The synthetic adapter models 500 queues and a 1 ms delay per request. On an M4 Pro the six-concurrent-request implementation averaged 96.4 ms for 500 calls. Pages of 100 averaged 6.0 ms for five calls. Network latency, throttling and actual page sizes in Azure will vary.

Full refreshes use paging from 12 queues (two waves of six). Smaller sets and manual single-row refreshes keep direct reads. The worker retains successful pages when a later read fails. The UI publishes one state update at start and one on completion, preserving newer per-entity reads and the last good values for stale rows.

`bun scripts/benchmark-message-search.ts` compares repeated body conversion against cached body searches on 5,000 synthetic messages (about 50 MiB). Report cold and warm results separately; this is a local computation benchmark, not a browser rendering or broker latency measurement.

## Source map

| Concern | Location |
|---|---|
| Native startup and command registration | `src-tauri/src/lib.rs` |
| Credentials and encrypted configuration | `src-tauri/src/store.rs` |
| Worker process, framing and pending responses | `src-tauri/src/commands/worker.rs` |
| Broker operations | `src-tauri/worker-go/handlers_*.go` |
| Operation contract and counts | `contracts/operation-outcome.json`, `operation_outcome.rs`, `operation_outcome.go`, `src/schemas/operation.ts` |
| Operation lifecycle | `src/utils/executeOperation.ts`, `src/hooks/useScript.ts`, `src/store/operationSlice.ts` |
| Bounded loaded message data | `src/store/messageSlice.ts` |
| Local journal | `src/store/journalSlice.ts`, `src/store/operationJournal.ts` |
| Connection generation and entity counts | `src/store/appStore.ts`, `src/store/countSlice.ts`, `src/hooks/useEntityList.ts` |

The store remains a single Zustand store with focused operation, message, journal and count slices. Use narrow subscriptions with `useShallow` for multiple fields. Async callbacks must verify their connection generation and target before changing visible data. Do not reset operation ownership when navigating to another entity.

When changing the wire contract, update all three languages and shared fixtures together. Worker protocol v3 rejects earlier sidecars. Manual sends now use a run ID, a shared deadline and a structured result. See `contracts/send-message.json` and `contracts/recovery-campaign.json`. Rebuild the sidecar after pulling protocol changes. Sequence numbers remain canonical decimal strings across the frontend boundary; never round them through JavaScript numbers.
