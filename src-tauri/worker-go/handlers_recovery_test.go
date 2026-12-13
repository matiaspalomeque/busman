package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus"
)

func recoveryTestParams() recoveryCampaignParams {
	return recoveryCampaignParams{QueueName: "orders", RunID: "campaign", ScanBudget: 500, MaxMessages: 2, MessagesPerSecond: 50,
		Targets: []recoveryCampaignTarget{{SequenceNumber: "2"}, {SequenceNumber: "4"}}}
}

func TestRecoveryCampaignSharedContractKeepsExactTargets(t *testing.T) {
	raw, err := os.ReadFile("../../contracts/recovery-campaign.json")
	if err != nil {
		t.Fatal(err)
	}
	var params recoveryCampaignParams
	if err := json.Unmarshal(raw, &params); err != nil {
		t.Fatal(err)
	}
	actions, err := params.replayActions()
	if err != nil {
		t.Fatal(err)
	}
	if len(actions) != 2 || actions[0].SequenceNumber != 9007199254740993 || actions[1].SequenceNumber != 9223372036854775807 || actions[0].MessageID != "first" || actions[1].SessionID == nil || *actions[1].SessionID != "session" {
		t.Fatalf("campaign wire contract changed identities: %+v", actions)
	}
	if actions[1].State != "deferred" || actions[1].canScanAfterPeekFailure() {
		t.Fatal("a failed peek of a deferred target could start an active scan")
	}
}

func TestSingleMessageScanAfterPeekFailure(t *testing.T) {
	for state, expected := range map[string]bool{"": true, "active": true, "scheduled": false, "deferred": false, "Deferred": false} {
		action := singleMessageActionParams{State: state}
		if action.canScanAfterPeekFailure() != expected {
			t.Errorf("unexpected active scan decision for %q", state)
		}
	}
}

func TestRecoveryCampaignRejectsInvalidPlansBeforeDispatch(t *testing.T) {
	for name, mutate := range map[string]func(*recoveryCampaignParams){
		"empty cohort":     func(p *recoveryCampaignParams) { p.Targets = nil },
		"budget mismatch":  func(p *recoveryCampaignParams) { p.ScanBudget = 499 },
		"count mismatch":   func(p *recoveryCampaignParams) { p.MaxMessages = 3 },
		"count exceeded":   func(p *recoveryCampaignParams) { p.MaxMessages = 1 },
		"zero count":       func(p *recoveryCampaignParams) { p.MaxMessages = 0 },
		"excessive count":  func(p *recoveryCampaignParams) { p.MaxMessages = 5001 },
		"zero rate":        func(p *recoveryCampaignParams) { p.MessagesPerSecond = 0 },
		"excessive rate":   func(p *recoveryCampaignParams) { p.MessagesPerSecond = 101 },
		"duplicate target": func(p *recoveryCampaignParams) { p.Targets[1] = p.Targets[0] },
		"rounded target":   func(p *recoveryCampaignParams) { p.Targets[1].SequenceNumber = "9.007199254740993e15" },
		"overflow target":  func(p *recoveryCampaignParams) { p.Targets[1].SequenceNumber = "9223372036854775808" },
		"mixed sources":    func(p *recoveryCampaignParams) { p.TopicName = "topic"; p.SubscriptionName = "sub" },
		"missing source":   func(p *recoveryCampaignParams) { p.QueueName = "" },
		"partial source":   func(p *recoveryCampaignParams) { p.QueueName = ""; p.TopicName = "topic" },
	} {
		t.Run(name, func(t *testing.T) {
			params := recoveryTestParams()
			mutate(&params)
			called := false
			_, err := runRecoveryCampaign(context.Background(), params, func(context.Context, singleMessageActionParams) (any, error) {
				called = true
				return nil, nil
			})
			if err == nil || called {
				t.Fatalf("invalid plan dispatched work: called=%v err=%v", called, err)
			}
		})
	}
}

type recoveryTimedSender struct {
	fakeSingleMessageSender
	sendTimes []time.Time
}

func (s *recoveryTimedSender) SendMessage(ctx context.Context, message *azservicebus.Message, options *azservicebus.SendMessageOptions) error {
	s.sendTimes = append(s.sendTimes, time.Now())
	return s.fakeSingleMessageSender.SendMessage(ctx, message, options)
}

func TestRecoveryCampaignReplaysOnlyItsFixedCohortAndPacesActualSends(t *testing.T) {
	params := recoveryTestParams()
	receiver := &fakeSingleMessageActionReceiver{}
	for _, sequence := range []int64{1, 2, 3, 4, 5} {
		receiver.receiveSteps = append(receiver.receiveSteps, fakeSingleReceiveStep{messages: peekTestMessages("dlq", sequence)})
	}
	sender := &recoveryTimedSender{}
	tracker := newOperationTracker()
	ctx := context.WithValue(context.Background(), outcomeContextKey{}, tracker)
	_, err := runRecoveryCampaign(ctx, params, func(ctx context.Context, action singleMessageActionParams) (any, error) {
		if action.Action != "replay" || !action.IsDlq || action.sourceSubQueue() != azservicebus.SubQueueDeadLetter || action.destination().Name != "orders" {
			return nil, fmt.Errorf("campaign escaped its DLQ replay scope: %+v", action)
		}
		// A slow first lookup must not cause the second actual send to burst.
		if action.SequenceNumber == 2 {
			time.Sleep(40 * time.Millisecond)
		}
		_, err := scanActiveSingleMessage(ctx, receiver, receiver, nil, action.SequenceNumber,
			activeSingleMessageScanConfig{ScanBudget: 500, BatchSize: 1, MaxWaitMs: 1000, TargetKnown: true, CleanupConcurrency: 1},
			func(ctx context.Context, target *azservicebus.ReceivedMessage) error {
				return performSingleMessageTargetAction(ctx, action, receiver, sender, target, false, 1000, nil)
			})
		return nil, err
	})
	if err != nil {
		t.Fatal(err)
	}
	_, abandoned, completed, _ := receiver.snapshot()
	if fmt.Sprint(completed) != "[2 4]" || fmt.Sprint(abandoned) != "[1 3]" || receiver.receiveCalls != 4 {
		t.Fatalf("cohort escaped: completed=%v abandoned=%v receive calls=%d", completed, abandoned, receiver.receiveCalls)
	}
	if len(sender.sendTimes) != 2 || sender.sendTimes[1].Sub(sender.sendTimes[0]) < 20*time.Millisecond {
		t.Fatalf("actual sends exceeded 50/s: %v", sender.sendTimes)
	}
	for _, message := range sender.messages {
		if message.ApplicationProperties["BusmanReplayRunId"] != params.RunID {
			t.Fatal("outbound message lost its campaign marker")
		}
	}
	if counts := tracker.snapshot(); counts.Sent != 2 || counts.Settled != 2 {
		t.Fatalf("lost confirmed campaign counts: %+v", counts)
	}
}

func TestRecoveryCampaignStopInterruptsPacingBeforeNextTarget(t *testing.T) {
	ctx, run := stoppedTestRun(t)
	params := recoveryTestParams()
	params.MessagesPerSecond = 1
	first := make(chan struct{})
	done := make(chan error, 1)
	called := 0
	go func() {
		_, err := runRecoveryCampaign(ctx, params, func(ctx context.Context, _ singleMessageActionParams) (any, error) {
			called++
			recordOperation(ctx, "dlq", 1, 1, 0, 0)
			if called == 1 {
				close(first)
			}
			return nil, nil
		})
		done <- err
	}()
	select {
	case <-first:
	case <-time.After(time.Second):
		t.Fatal("campaign did not start")
	}
	if err := cancelRun(t.Name()); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) || called != 1 {
			t.Fatalf("Stop dispatched another target: calls=%d err=%v", called, err)
		}
		outcome := run.tracker.finish(t.Name(), err)
		if outcome.Status != "stopped" || outcome.Counts.Settled != 1 {
			t.Fatalf("lost confirmed work after Stop: %+v", outcome)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("Stop did not interrupt the one-second pacing interval")
	}
}

func TestRecoveryCampaignStopsOnUncertainSettlementAndRetainsPartialCounts(t *testing.T) {
	params := recoveryTestParams()
	params.Targets = []recoveryCampaignTarget{{SequenceNumber: "1"}, {SequenceNumber: "2"}, {SequenceNumber: "3"}}
	params.MaxMessages = 3
	receiver := &fakeSingleMessageActionReceiver{completeErr: map[int64]error{2: errors.New("ack lost")}}
	sender := &fakeSingleMessageSender{}
	tracker := newOperationTracker()
	ctx := context.WithValue(context.Background(), outcomeContextKey{}, tracker)
	called := 0
	_, err := runRecoveryCampaign(ctx, params, func(ctx context.Context, action singleMessageActionParams) (any, error) {
		called++
		return nil, performSingleMessageTargetAction(ctx, action, receiver, sender,
			peekTestMessages("dlq", action.SequenceNumber)[0], false, 1000, nil)
	})
	outcome := tracker.finish("campaign", err)
	if err == nil || called != 2 || outcome.Status != "unknown" || outcome.Counts.Sent != 2 || outcome.Counts.Settled != 1 || outcome.Counts.SettlementUnconfirmed != 1 {
		t.Fatalf("uncertain settlement did not halt the campaign: calls=%d err=%v outcome=%+v", called, err, outcome)
	}
}

func TestRecoveryCampaignUsesSubscriptionParentAndEffectiveBudget(t *testing.T) {
	p := recoveryTestParams()
	p.QueueName = ""
	p.TopicName, p.SubscriptionName = "orders-topic", "billing"
	for value, budget := range map[string]int{"1": 50, "120": 120, "600": 500, "0": 500, "": 500, "x": 500} {
		p.Env = map[string]string{"SINGLE_MSG_SCAN_BUDGET": value}
		p.ScanBudget = budget
		raw, err := json.Marshal(p)
		if err != nil {
			t.Fatal(err)
		}
		got, err := handlers["recoveryScanBudget"](raw)
		if err != nil || got != budget {
			t.Fatalf("preview budget for %q: got %v, want %d, err %v", value, got, budget, err)
		}
		actions, err := p.replayActions()
		if err != nil {
			t.Fatal(err)
		}
		for _, action := range actions {
			if !action.isSubscription() || action.SubscriptionName != "billing" || action.destination().Name != "orders-topic" || action.destination().Kind != messageDestinationTopic || action.sourceSubQueue() != azservicebus.SubQueueDeadLetter {
				t.Fatalf("subscription escaped its source or destination: %+v", action)
			}
		}
	}
}

func TestRecoveryCampaignRejectsAChangedBudgetBeforeDispatch(t *testing.T) {
	if !hasStructuredOutcome("recoverDlq") {
		t.Fatal("recovery must retain partial and uncertain results")
	}
	raw := json.RawMessage(`{"queueName":"orders","maxMessages":1,"messagesPerSecond":1,"scanBudget":100,"targets":[{"sequenceNumber":"1"}],"env":{"SERVICE_BUS_CONNECTION_STRING":"invalid"}}`)
	_, err := cancellableHandlers["recoverDlq"](context.Background(), raw)
	if err == nil || !strings.Contains(err.Error(), "lookup limit changed") {
		t.Fatalf("unexpected dispatch result: %v", err)
	}
}

func TestRecoveryCampaignStopsBeforeTheNextTargetOnFailure(t *testing.T) {
	for _, scenario := range []string{"stale identity", "unconfirmed send", "cleanup failure"} {
		t.Run(scenario, func(t *testing.T) {
			ctx, run := stoppedTestRun(t)
			params := recoveryTestParams()
			receiver := &fakeSingleMessageActionReceiver{receiveSteps: []fakeSingleReceiveStep{
				{messages: peekTestMessages("dlq", 1)},
				{messages: peekTestMessages("dlq", 2)},
			}}
			sender := &fakeSingleMessageSender{}
			expected := SourceOutcome{}
			status := "error"
			switch scenario {
			case "stale identity":
				params.Targets[0].MessageID = "previous"
			case "unconfirmed send":
				sender.sendErr = errors.New("ack lost")
				status = "unknown"
				expected.SendUnconfirmed = 1
			case "cleanup failure":
				receiver.abandonErr = map[int64]error{1: errors.New("release failed")}
				expected.Sent, expected.Settled = 1, 1
			}
			calls := 0
			_, err := runRecoveryCampaign(ctx, params, func(ctx context.Context, action singleMessageActionParams) (any, error) {
				calls++
				return scanActiveSingleMessage(ctx, receiver, receiver, nil, action.SequenceNumber,
					activeSingleMessageScanConfig{ScanBudget: 50, BatchSize: 1, MaxWaitMs: 1000, TargetKnown: true, CleanupConcurrency: 1},
					func(ctx context.Context, target *azservicebus.ReceivedMessage) error {
						return performSingleMessageTargetAction(ctx, action, receiver, sender, target, false, 1000, nil)
					})
			})
			outcome := run.tracker.finish(t.Name(), err)
			if err == nil || calls != 1 || outcome.Status != status || outcome.Counts.SourceOutcome != expected {
				t.Fatalf("calls=%d outcome=%+v err=%v", calls, outcome, err)
			}
			if sender.sent != expected.Sent+expected.SendUnconfirmed || len(receiver.completed) != expected.Settled {
				t.Fatalf("unexpected transfer attempts: sends=%d completions=%v", sender.sent, receiver.completed)
			}
		})
	}
}
