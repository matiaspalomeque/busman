package main

import (
	"context"
	"strings"
	"sync"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/azcore/runtime"
	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus/admin"
)

const countConcurrency = 6
const queuePagingThreshold = 2 * countConcurrency
const queueCountPageSize = 100

type countClient interface {
	GetQueueRuntimeProperties(context.Context, string, *admin.GetQueueRuntimePropertiesOptions) (*admin.GetQueueRuntimePropertiesResponse, error)
	NewListQueuesRuntimePropertiesPager(*admin.ListQueuesRuntimePropertiesOptions) *runtime.Pager[admin.ListQueuesRuntimePropertiesResponse]
	NewListSubscriptionsRuntimePropertiesPager(string, *admin.ListSubscriptionsRuntimePropertiesOptions) *runtime.Pager[admin.ListSubscriptionsRuntimePropertiesResponse]
}

// Refresh the requested tree only. A queue created after discovery does not
// enter the cache until the tree is reloaded. Keep completed pages on failure.
func listQueueCounts(ctx context.Context, client countClient, names []string) entityCountsResult {
	var result entityCountsResult
	missing := make(map[string]string, len(names))
	for _, name := range names {
		missing[strings.ToLower(name)] = name
	}
	pager := client.NewListQueuesRuntimePropertiesPager(&admin.ListQueuesRuntimePropertiesOptions{MaxPageSize: queueCountPageSize})
	reason := "Queue not returned by runtime inventory"
	for len(missing) > 0 && pager.More() {
		page, err := pager.NextPage(ctx)
		if err != nil {
			reason = err.Error()
			break
		}
		for _, item := range page.QueueRuntimeProperties {
			key := strings.ToLower(item.QueueName)
			if name, ok := missing[key]; ok {
				result.Queues = append(result.Queues, queueCountResult{Name: name, Active: int64(item.ActiveMessageCount), DLQ: int64(item.DeadLetterMessageCount)})
				delete(missing, key)
			}
		}
	}
	for _, name := range missing {
		result.Errors = append(result.Errors, entityCountError{Kind: "queue", Name: name, Error: reason})
	}
	return result
}

func listSubscriptionCounts(ctx context.Context, client countClient, topic string) entityCountsResult {
	var result entityCountsResult
	pager := client.NewListSubscriptionsRuntimePropertiesPager(topic, nil)
	for pager.More() {
		page, err := pager.NextPage(ctx)
		if err != nil {
			result.Errors = append(result.Errors, entityCountError{Kind: "topic", Name: topic, Error: err.Error()})
			break
		}
		for _, sub := range page.SubscriptionRuntimeProperties {
			result.Subscriptions = append(result.Subscriptions, subscriptionCountResult{
				Topic: topic, Subscription: sub.SubscriptionName,
				Active: int64(sub.ActiveMessageCount), DLQ: int64(sub.DeadLetterMessageCount),
			})
		}
	}
	return result
}

func collectEntityCounts(ctx context.Context, client countClient, queues, topics []string, paged bool) entityCountsResult {
	type job struct {
		name  string
		topic bool
	}
	jobs := make(chan job, len(queues)+len(topics))
	if paged && len(queues) > 0 {
		jobs <- job{}
	} else {
		for _, name := range queues {
			jobs <- job{name: name}
		}
	}
	for _, topic := range topics {
		jobs <- job{name: topic, topic: true}
	}
	close(jobs)
	result := entityCountsResult{Queues: []queueCountResult{}, Subscriptions: []subscriptionCountResult{}, Errors: []entityCountError{}}
	var mu sync.Mutex
	var workers sync.WaitGroup
	for range min(len(jobs), countConcurrency) {
		workers.Go(func() {
			for j := range jobs {
				var part entityCountsResult
				switch {
				case j.topic:
					subctx, cancel := context.WithTimeout(ctx, 25*time.Second)
					part = listSubscriptionCounts(subctx, client, j.name)
					cancel()
				case paged:
					part = listQueueCounts(ctx, client, queues)
				default:
					subctx, cancel := context.WithTimeout(ctx, 20*time.Second)
					resp, err := client.GetQueueRuntimeProperties(subctx, j.name, nil)
					cancel()
					if err != nil {
						part.Errors = append(part.Errors, entityCountError{Kind: "queue", Name: j.name, Error: err.Error()})
					} else if resp != nil {
						part.Queues = append(part.Queues, queueCountResult{Name: j.name, Active: int64(resp.ActiveMessageCount), DLQ: int64(resp.DeadLetterMessageCount)})
					} else {
						part.Errors = append(part.Errors, entityCountError{Kind: "queue", Name: j.name, Error: "Missing queue counts"})
					}
				}
				mu.Lock()
				result.Queues = append(result.Queues, part.Queues...)
				result.Subscriptions = append(result.Subscriptions, part.Subscriptions...)
				result.Errors = append(result.Errors, part.Errors...)
				mu.Unlock()
			}
		})
	}
	workers.Wait()
	return result
}
