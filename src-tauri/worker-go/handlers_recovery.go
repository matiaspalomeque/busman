package main

import (
	"context"
	"encoding/json"
	"fmt"
	"time"
)

const maxRecoveryMessages = 5000
const maxRecoveryMessagesPerSecond = 100

func handleRecoveryScanBudget(raw json.RawMessage) (any, error) {
	var p struct {
		Env map[string]string `json:"env"`
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid scan budget params: %w", err)
	}
	return singleMessageScanBudget(p.Env), nil
}

type recoveryCampaignTarget struct {
	SequenceNumber string  `json:"sequenceNumber"`
	MessageID      string  `json:"messageId"`
	SessionID      *string `json:"sessionId,omitempty"`
	State          string  `json:"state,omitempty"`
}

type recoveryCampaignParams struct {
	subscriptionSource
	QueueName         string                   `json:"queueName"`
	Targets           []recoveryCampaignTarget `json:"targets"`
	ScanBudget        int                      `json:"scanBudget"`
	MaxMessages       int                      `json:"maxMessages"`
	MessagesPerSecond int                      `json:"messagesPerSecond"`
	Env               map[string]string        `json:"env"`
	RunID             string                   `json:"runId"`
}

func (p recoveryCampaignParams) replayActions() ([]singleMessageActionParams, error) {
	if p.ScanBudget != singleMessageScanBudget(p.Env) {
		return nil, fmt.Errorf("the lookup limit changed; preview recovery again")
	}
	if p.MaxMessages < 1 || p.MaxMessages > maxRecoveryMessages {
		return nil, fmt.Errorf("maxMessages must be between 1 and %d", maxRecoveryMessages)
	}
	if p.MessagesPerSecond < 1 || p.MessagesPerSecond > maxRecoveryMessagesPerSecond {
		return nil, fmt.Errorf("messagesPerSecond must be between 1 and %d", maxRecoveryMessagesPerSecond)
	}
	if len(p.Targets) != p.MaxMessages {
		return nil, fmt.Errorf("target count must match maxMessages")
	}
	if p.QueueName != "" {
		if p.TopicName != "" || p.SubscriptionName != "" {
			return nil, fmt.Errorf("select either a queue or a topic subscription")
		}
		if err := validateEntityName(p.QueueName, "Queue"); err != nil {
			return nil, err
		}
	} else {
		if err := validateEntityName(p.TopicName, "Topic"); err != nil {
			return nil, err
		}
		if err := validateEntityName(p.SubscriptionName, "Subscription"); err != nil {
			return nil, err
		}
	}

	seen := make(map[int64]bool, len(p.Targets))
	actions := make([]singleMessageActionParams, 0, len(p.Targets))
	for _, target := range p.Targets {
		sequence, err := parseSequenceNumber(target.SequenceNumber)
		if err != nil {
			return nil, err
		}
		if seen[sequence] {
			return nil, fmt.Errorf("duplicate cohort sequence number %s", target.SequenceNumber)
		}
		seen[sequence] = true
		actions = append(actions, singleMessageActionParams{
			subscriptionSource: p.subscriptionSource,
			Action:             "replay", SequenceNumber: sequence, MessageID: target.MessageID,
			SessionID: target.SessionID, State: target.State, IsDlq: true, SourceSubQueue: "deadLetter",
			QueueName: p.QueueName, DestTopic: p.TopicName, Env: p.Env, RunID: p.RunID,
		})
	}
	return actions, nil
}

// Compose the existing exact-message operation, keeping one run/tracker and its
// normal lock cleanup, duplicate-detection policy and settlement guarantees.
func runRecoveryCampaign(ctx context.Context, p recoveryCampaignParams, replay func(context.Context, singleMessageActionParams) (any, error)) (any, error) {
	actions, err := p.replayActions()
	if err != nil {
		return nil, err
	}
	// Round up: a truncated interval could exceed the requested rate. Wait after
	// each completed operation, so slow resolution cannot bunch actual sends and
	// no receiver/message locks are retained during pacing.
	interval := (time.Second + time.Duration(p.MessagesPerSecond) - 1) / time.Duration(p.MessagesPerSecond)
	started := time.Now()
	for i, action := range actions {
		if i > 0 {
			timer := time.NewTimer(interval)
			select {
			case <-ctx.Done():
				timer.Stop()
				return nil, ctx.Err()
			case <-timer.C:
			}
		}
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if _, err := replay(ctx, action); err != nil {
			return nil, fmt.Errorf("campaign stopped at message %s (%d of %d): %w", p.Targets[i].SequenceNumber, i+1, len(actions), err)
		}
		emitProgress(p.RunID, fmt.Sprintf("Recovery: %d of %d selected messages replayed (limit %d/s)", i+1, len(actions), p.MessagesPerSecond), elapsedSince(started))
	}
	return nil, nil
}

func handleRecoverDlq(ctx context.Context, raw json.RawMessage) (any, error) {
	var p recoveryCampaignParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid campaign params: %w", err)
	}
	// Keep one credential for the run so Entra does not invoke Azure CLI for
	// each target. Receivers and their locks still close between targets.
	cs, err := requireConnection(p.Env)
	if err != nil {
		return nil, err
	}
	return runRecoveryCampaign(ctx, p, func(ctx context.Context, action singleMessageActionParams) (any, error) {
		return runSingleMessageAction(ctx, action, cs)
	})
}
