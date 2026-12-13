package main

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/azcore/runtime"
	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus/admin"
)

type syntheticCounts struct {
	countClient
	names    []string
	latency  time.Duration
	failPage int32
	requests atomic.Int32
}

func (s *syntheticCounts) GetQueueRuntimeProperties(context.Context, string, *admin.GetQueueRuntimePropertiesOptions) (*admin.GetQueueRuntimePropertiesResponse, error) {
	s.requests.Add(1)
	time.Sleep(s.latency)
	return &admin.GetQueueRuntimePropertiesResponse{QueueRuntimeProperties: admin.QueueRuntimeProperties{ActiveMessageCount: 7}}, nil
}

func (s *syntheticCounts) NewListQueuesRuntimePropertiesPager(options *admin.ListQueuesRuntimePropertiesOptions) *runtime.Pager[admin.ListQueuesRuntimePropertiesResponse] {
	index := 0
	return runtime.NewPager(runtime.PagingHandler[admin.ListQueuesRuntimePropertiesResponse]{
		More: func(admin.ListQueuesRuntimePropertiesResponse) bool { return index < len(s.names) },
		Fetcher: func(ctx context.Context, _ *admin.ListQueuesRuntimePropertiesResponse) (admin.ListQueuesRuntimePropertiesResponse, error) {
			var page admin.ListQueuesRuntimePropertiesResponse
			time.Sleep(s.latency)
			if s.requests.Add(1) == s.failPage {
				return page, errors.New("page unavailable")
			}
			if err := ctx.Err(); err != nil {
				return page, err
			}
			end := min(index+int(options.MaxPageSize), len(s.names))
			for ; index < end; index++ {
				page.QueueRuntimeProperties = append(page.QueueRuntimeProperties, admin.QueueRuntimePropertiesItem{
					QueueName: s.names[index], QueueRuntimeProperties: admin.QueueRuntimeProperties{ActiveMessageCount: 7},
				})
			}
			return page, nil
		},
	})
}

func syntheticQueueNames(n int) []string {
	names := make([]string, n)
	for i := range names {
		names[i] = fmt.Sprintf("orders-%d", i)
	}
	return names
}

func TestCountRefreshPartialPage(t *testing.T) {
	names := syntheticQueueNames(500)
	client := &syntheticCounts{names: names, failPage: 3}
	result := collectEntityCounts(t.Context(), client, names, nil, true)
	if len(result.Queues) != 200 || len(result.Errors) != 300 || result.Errors[0].Error != "page unavailable" || client.requests.Load() != 3 {
		t.Fatalf("got %d counts, %d failures in %d requests", len(result.Queues), len(result.Errors), client.requests.Load())
	}
}

func TestCountRefreshTracksOnlyRequestedQueues(t *testing.T) {
	client := &syntheticCounts{names: []string{"added", "orders", "orders"}}
	result := listQueueCounts(t.Context(), client, []string{"Orders", "removed"})
	if len(result.Queues) != 1 || result.Queues[0].Name != "Orders" || len(result.Errors) != 1 || result.Errors[0].Name != "removed" {
		t.Fatalf("%+v", result)
	}
}

func BenchmarkCountRefresh(b *testing.B) {
	names := syntheticQueueNames(500)
	for _, paged := range []bool{false, true} {
		b.Run(fmt.Sprintf("paged=%t", paged), func(b *testing.B) {
			client := &syntheticCounts{names: names, latency: time.Millisecond}
			for b.Loop() {
				result := collectEntityCounts(b.Context(), client, names, nil, paged)
				if len(result.Queues) != len(names) || len(result.Errors) > 0 {
					b.Fatal("missing counts")
				}
			}
			b.ReportMetric(float64(client.requests.Load())/float64(b.N), "requests/op")
		})
	}
}
