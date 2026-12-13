package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus"
	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus/admin"
)

// ─── 7. sendMessage ──────────────────────────────────────────────────────────

type sendPayload struct {
	Body                    string         `json:"body"`
	BodyEncoding            string         `json:"bodyEncoding"`
	ContentType             string         `json:"contentType"`
	Subject                 string         `json:"subject"`
	MessageID               string         `json:"messageId"`
	CorrelationID           string         `json:"correlationId"`
	SessionID               string         `json:"sessionId"`
	ApplicationProperties   map[string]any `json:"applicationProperties"`
	ScheduledEnqueueTimeUTC string         `json:"scheduledEnqueueTimeUtc"`
}

type sendMessageParams struct {
	EntityName string            `json:"entityName"`
	EntityKind string            `json:"entityKind"`
	Env        map[string]string `json:"env"`
	Message    sendPayload       `json:"message"`
	RunID      string            `json:"runId"`
}

// Include time waiting for a worker slot and any queue validation in the send budget.
func sendDispatchContext(parent context.Context, raw json.RawMessage, started time.Time) (context.Context, context.CancelFunc) {
	var limits struct {
		DeadlineUnixMs int64             `json:"deadlineUnixMs"`
		Env            map[string]string `json:"env"`
	}
	if err := json.Unmarshal(raw, &limits); err != nil {
		return context.WithDeadline(parent, started)
	}
	deadline := started.Add(time.Duration(boundedIntFromEnv(limits.Env, "MAX_WAIT_TIME_IN_MS", 60000, 60000)) * time.Millisecond)
	if limits.DeadlineUnixMs > 0 && time.UnixMilli(limits.DeadlineUnixMs).Before(deadline) {
		deadline = time.UnixMilli(limits.DeadlineUnixMs)
	}
	return context.WithDeadline(parent, deadline)
}

type queueSessionAdmin interface {
	GetQueue(context.Context, string, *admin.GetQueueOptions) (*admin.GetQueueResponse, error)
}

func validateSendSessionRequirement(
	ctx context.Context,
	client queueSessionAdmin,
	entityKind string,
	entityName string,
	sessionID string,
) error {
	switch entityKind {
	case "topic":
		// Session requirements belong to subscriptions, not the topic sender.
		return nil
	case "queue":
	default:
		return fmt.Errorf("entityKind must be queue or topic")
	}

	response, err := client.GetQueue(ctx, entityName, nil)
	if err != nil {
		return fmt.Errorf("read queue session requirement: %w", err)
	}
	if response == nil {
		return fmt.Errorf("queue %q was not found", entityName)
	}
	if response.RequiresSession != nil && *response.RequiresSession && strings.TrimSpace(sessionID) == "" {
		return fmt.Errorf("queue %q requires sessions; enter a non-blank Session Id before sending", entityName)
	}
	return nil
}

func outboundMessage(msg sendPayload) (*azservicebus.Message, error) {
	var body []byte
	switch msg.BodyEncoding {
	case "", "utf8":
		body = []byte(msg.Body)
	case "base64":
		var err error
		body, err = base64.StdEncoding.Strict().DecodeString(msg.Body)
		if err != nil || strings.ContainsAny(msg.Body, "\r\n") {
			return nil, fmt.Errorf("invalid Base64 message body")
		}
	default:
		return nil, fmt.Errorf("unsupported message body encoding")
	}
	props := cloneApplicationProperties(msg.ApplicationProperties)
	delete(props, "BusmanReplayRunId")
	sbMsg := &azservicebus.Message{Body: body, ApplicationProperties: props}
	if msg.ContentType != "" {
		sbMsg.ContentType = &msg.ContentType
	}
	if msg.Subject != "" {
		sbMsg.Subject = &msg.Subject
	}
	if msg.MessageID != "" {
		sbMsg.MessageID = &msg.MessageID
	}
	if msg.CorrelationID != "" {
		sbMsg.CorrelationID = &msg.CorrelationID
	}
	if msg.SessionID != "" {
		sbMsg.SessionID = &msg.SessionID
	}
	if msg.ScheduledEnqueueTimeUTC != "" {
		t, err := time.Parse(time.RFC3339, msg.ScheduledEnqueueTimeUTC)
		if err != nil {
			return nil, fmt.Errorf("scheduledEnqueueTimeUtc must be an RFC3339 timestamp: %w", err)
		}
		sbMsg.ScheduledEnqueueTime = &t
	}
	return sbMsg, nil
}

func sendWithConfirmation(ctx context.Context, sender singleMessageSender, msg *azservicebus.Message) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	// Stop only prevents intake. Preserve the original deadline for an in-flight acknowledgment.
	work := operationWorkContext(ctx)
	if deadline, ok := ctx.Deadline(); ok {
		var cancel context.CancelFunc
		work, cancel = context.WithDeadline(work, deadline)
		defer cancel()
	}
	if err := work.Err(); err != nil {
		return err
	}
	recordOperation(ctx, "send", 0, 0, 1, 0)
	if err := sender.SendMessage(work, msg, nil); err != nil {
		return fmt.Errorf("send acknowledgment not received: %w", err)
	}
	recordOperation(ctx, "send", 1, 0, -1, 0)
	return nil
}

func handleSendMessage(ctx context.Context, raw json.RawMessage) (any, error) {
	var p sendMessageParams
	if err := json.Unmarshal(raw, &p); err != nil {
		return nil, fmt.Errorf("invalid params: %w", err)
	}
	if p.RunID == "" {
		return nil, fmt.Errorf("missing send runId")
	}
	cs, err := requireConnection(p.Env)
	if err != nil {
		return nil, err
	}
	if err := validateEntityName(p.EntityName, "Entity"); err != nil {
		return nil, err
	}
	sbMsg, err := outboundMessage(p.Message)
	if err != nil {
		return nil, err
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	var adminClient queueSessionAdmin
	if p.EntityKind == "queue" {
		adminClient, err = getAdminClient(cs)
		if err != nil {
			return nil, err
		}
	}
	if err := validateSendSessionRequirement(ctx, adminClient, p.EntityKind, p.EntityName, p.Message.SessionID); err != nil {
		return nil, fmt.Errorf("cannot safely send to %q: %w", p.EntityName, err)
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	client, err := cs.newClient()
	if err != nil {
		return nil, fmt.Errorf("service bus client error: %w", err)
	}
	defer closeWithTimeout(client)
	sender, err := client.NewSender(p.EntityName, nil)
	if err != nil {
		return nil, fmt.Errorf("sender error: %w", err)
	}
	defer closeWithTimeout(sender)
	if err := sendWithConfirmation(ctx, sender, sbMsg); err != nil {
		return nil, err
	}
	return map[string]bool{"sent": true}, nil
}
