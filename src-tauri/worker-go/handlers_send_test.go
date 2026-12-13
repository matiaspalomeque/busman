package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus"
)

func TestSendBinaryContract(t *testing.T) {
	raw, err := os.ReadFile("../../contracts/send-message.json")
	if err != nil {
		t.Fatal(err)
	}
	var request sendMessageParams
	if err := json.Unmarshal(raw, &request); err != nil {
		t.Fatal(err)
	}
	original := []byte{0xff, 0x80, 0x06}
	record := peekedMessageRecord(&azservicebus.ReceivedMessage{Body: original}, "normal", "orders")
	if record["bodyEncoding"] != request.Message.BodyEncoding || record["body"] != request.Message.Body || record["bodyIsJson"] != false {
		t.Fatalf("binary body was changed: %v", record)
	}
	request.Message.ApplicationProperties["BusmanReplayRunId"] = "prior"
	out, err := outboundMessage(request.Message)
	if err != nil || !bytes.Equal(out.Body, original) || *out.MessageID != "msg-42" || out.ApplicationProperties["order"] != float64(12) {
		t.Fatalf("invalid round trip: %v, %v", out, err)
	}
	if _, found := out.ApplicationProperties["BusmanReplayRunId"]; found || request.Message.ApplicationProperties["BusmanReplayRunId"] != "prior" {
		t.Fatal("copy inherited replay marker or mutated the template")
	}
	for _, body := range []string{"!", "a", "/x==", "/4\nAG"} {
		if _, err := outboundMessage(sendPayload{Body: body, BodyEncoding: "base64"}); err == nil {
			t.Fatalf("accepted invalid %q", body)
		}
	}
}

func TestSendDeadlineIncludesWaitingAndValidation(t *testing.T) {
	started := time.Now().Truncate(time.Millisecond)
	raw, _ := json.Marshal(map[string]any{"deadlineUnixMs": started.Add(8 * time.Second).UnixMilli(), "env": map[string]string{"MAX_WAIT_TIME_IN_MS": "12000"}})
	ctx, cancel := sendDispatchContext(context.Background(), raw, started)
	defer cancel()
	if deadline, ok := ctx.Deadline(); !ok || !deadline.Equal(started.Add(8*time.Second)) {
		t.Fatalf("deadline %v", deadline)
	}
	tracker := newOperationTracker()
	expired, end := sendDispatchContext(context.WithValue(context.Background(), outcomeContextKey{}, tracker), raw, started.Add(-15*time.Second))
	defer end()
	sender := &fakeSingleMessageSender{}
	err := sendWithConfirmation(expired, sender, &azservicebus.Message{})
	outcome := tracker.finish("expired", err)
	if !errors.Is(err, context.DeadlineExceeded) || outcome.Status != "error" || outcome.Counts.SendUnconfirmed != 0 || sender.sent != 0 {
		t.Fatalf("unexpected pre-dispatch result %+v", outcome)
	}
}

// Simulate an accepted message whose broker response arrives after Stop or is lost.
type acknowledgedSend func(context.Context) error

func (send acknowledgedSend) SendMessage(ctx context.Context, _ *azservicebus.Message, _ *azservicebus.SendMessageOptions) error {
	return send(ctx)
}

func TestSendAcknowledgmentAfterStop(t *testing.T) {
	for _, lost := range []bool{true, false} {
		runID := "manual-send"
		ctx, run, err := registerRun(runID)
		if err != nil {
			t.Fatal(err)
		}
		ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
		deadline, _ := ctx.Deadline()
		sender := acknowledgedSend(func(work context.Context) error {
			if err := cancelRun(runID); err != nil {
				t.Fatal(err)
			}
			if d, ok := work.Deadline(); !ok || !d.Equal(deadline) || work.Err() != nil {
				t.Fatal("lost original deadline or in-flight confirmation")
			}
			if lost {
				return context.DeadlineExceeded
			}
			return nil
		})
		err = sendWithConfirmation(ctx, sender, &azservicebus.Message{})
		outcome := run.tracker.finish(runID, err)
		cancel()
		finishRun(runID, run)
		if lost {
			if outcome.Status != "unknown" || outcome.Counts.SendUnconfirmed != 1 || outcome.Counts.Sent != 0 {
				t.Fatalf("lost ack: %+v", outcome)
			}
		} else if outcome.Status != "success" || outcome.Counts.SendUnconfirmed != 0 || outcome.Counts.Sent != 1 || outcome.Counts.Settled != 0 {
			t.Fatalf("late ack: %+v", outcome)
		}
	}
}
