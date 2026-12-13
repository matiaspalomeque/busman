package main

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/azcore"
	"github.com/Azure/azure-sdk-for-go/sdk/azcore/policy"
)

func TestRequireConnectionRejectsAmbiguousOrUntrustedNamespaces(t *testing.T) {
	for _, env := range []map[string]string{
		{},
		{"SERVICE_BUS_NAMESPACE": "orders.servicebus.windows.net", "SERVICE_BUS_CONNECTION_STRING": "secret"},
		{"SERVICE_BUS_NAMESPACE": "orders.servicebus.windows.net.example.org"},
		{"SERVICE_BUS_NAMESPACE": "example.org@orders.servicebus.windows.net"},
		{"SERVICE_BUS_NAMESPACE": "orders.servicebus.windows.net/;SharedAccessKey=secret"},
		{"SERVICE_BUS_NAMESPACE": "orders.servicebus.windows.net:8888"},
		{"SERVICE_BUS_NAMESPACE": "orders.other.servicebus.windows.net"},
		{"SERVICE_BUS_NAMESPACE": "1orders.servicebus.windows.net"},
		{"SERVICE_BUS_NAMESPACE": "orders-.servicebus.windows.net"},
	} {
		if _, err := requireConnection(env); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatalf("expected a sanitized validation error, got %v", err)
		}
	}
}

func TestConnectionAuthSupportsAdminMessagingAndCommonSourceLock(t *testing.T) {
	entraEnv := map[string]string{"SERVICE_BUS_NAMESPACE": "Orders.servicebus.windows.net"}
	entra, err := requireConnection(entraEnv)
	if err != nil {
		t.Fatal(err)
	}
	other, err := requireConnection(entraEnv)
	if err != nil || entra.credential == nil || entra.credential == other.credential {
		t.Fatal("expected an independent Entra credential for each operation")
	}
	sas, err := requireConnection(map[string]string{
		"SERVICE_BUS_CONNECTION_STRING": "Endpoint=sb://orders.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=dGVzdA==",
	})
	if err != nil || sas.credential != nil {
		t.Fatal("SAS must not use Azure CLI")
	}
	p := singleMessageActionParams{QueueName: "inbound"}
	if singleMessageSourceKey(entra.connectionString, p) != singleMessageSourceKey(sas.connectionString, p) {
		t.Fatal("same broker source must use the same lock across authentication modes")
	}
	for _, c := range []busConnection{entra, sas} {
		if _, err := getAdminClient(c); err != nil {
			t.Fatal(err)
		}
		client, err := c.newClient()
		if err != nil {
			t.Fatal(err)
		}
		closeWithTimeout(client)
	}
}

type stubCLI struct {
	token azcore.AccessToken
	err   error
	calls int
}

func (c *stubCLI) GetToken(_ context.Context, opts policy.TokenRequestOptions) (azcore.AccessToken, error) {
	c.calls++
	if len(opts.Scopes) != 1 || opts.Scopes[0] != "https://servicebus.azure.net//.default" {
		return azcore.AccessToken{}, errors.New("wrong service bus scope")
	}
	return c.token, c.err
}

func TestBrowseClaimMatchesSDKAndCachesOnlyFreshTokens(t *testing.T) {
	ctx := context.Background()
	const audience = "amqps://orders.servicebus.windows.net/inbound"
	cli := &stubCLI{token: azcore.AccessToken{Token: "fixture", ExpiresOn: time.Now().Add(time.Hour)}}
	credential := &operationCredential{cli: cli}
	c := busConnection{credential: credential}
	for range 2 {
		claim, err := c.browseClaim(ctx, nil, audience)
		if err != nil {
			t.Fatal(err)
		}
		if claim.Value != "fixture" || claim.ApplicationProperties["type"] != "jwt" ||
			claim.ApplicationProperties["name"] != audience ||
			claim.ApplicationProperties["expiration"] != strconv.FormatInt(cli.token.ExpiresOn.Unix(), 10) {
			t.Fatal("incorrect Entra AMQP claim")
		}
	}
	if cli.calls != 1 {
		t.Fatal("expected a single token acquisition for both claims")
	}
	credential.token.ExpiresOn = time.Now()
	cli.err = errors.New("sensitive CLI error")
	if _, err := c.browseClaim(ctx, nil, audience); err == nil || strings.Contains(err.Error(), "sensitive") || !strings.Contains(err.Error(), "az login") {
		t.Fatalf("expected actionable and sanitized token refresh error, got %v", err)
	}
	sas, err := (busConnection{}).browseClaim(ctx, map[string]string{"sharedaccesssignature": "fixture-sas"}, audience)
	if err != nil || sas.Value != "fixture-sas" || sas.ApplicationProperties["type"] != "servicebus.windows.net:sastoken" {
		t.Fatal("expected original SAS claim")
	}
}
