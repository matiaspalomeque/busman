package main

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/Azure/azure-sdk-for-go/sdk/azcore"
	"github.com/Azure/azure-sdk-for-go/sdk/azcore/policy"
	"github.com/Azure/azure-sdk-for-go/sdk/azidentity"
	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus"
	"github.com/Azure/azure-sdk-for-go/sdk/messaging/azservicebus/admin"
)

// Match azservicebus's scope, including the trailing slash on the resource.
const serviceBusScope = "https://servicebus.azure.net//.default"

var azureNamespace = regexp.MustCompile(`^[a-z][a-z0-9-]{4,48}[a-z0-9]\.servicebus\.windows\.net$`)

type busConnection struct {
	connectionString string // endpoint only for Entra, also used by the per-source lock
	namespace        string
	credential       azcore.TokenCredential
}

func requireConnection(env map[string]string) (busConnection, error) {
	cs := env["SERVICE_BUS_CONNECTION_STRING"]
	namespace := strings.ToLower(env["SERVICE_BUS_NAMESPACE"])
	if namespace == "" && cs != "" {
		return busConnection{connectionString: cs}, nil
	}
	if namespace == "" || cs != "" {
		return busConnection{}, errors.New("provide exactly one of SERVICE_BUS_CONNECTION_STRING or SERVICE_BUS_NAMESPACE")
	}
	// Never send the CLI user's bearer token to a custom endpoint.
	if !azureNamespace.MatchString(namespace) {
		return busConnection{}, errors.New("invalid public Azure Service Bus namespace")
	}
	cli, err := azidentity.NewAzureCLICredential(nil)
	if err != nil {
		return busConnection{}, errors.New("could not initialize Azure CLI authentication")
	}
	return busConnection{
		connectionString: "Endpoint=sb://" + namespace + "/;",
		namespace:        namespace,
		credential:       &operationCredential{cli: cli},
	}, nil
}

// AzureCLICredential starts az for every token request. Share one token across
// a single operation's HTTP pages and AMQP links, never across account changes
// between operations.
type operationCredential struct {
	cli   azcore.TokenCredential
	mu    sync.Mutex
	token azcore.AccessToken
}

func (c *operationCredential) GetToken(ctx context.Context, opts policy.TokenRequestOptions) (azcore.AccessToken, error) {
	if len(opts.Scopes) != 1 || opts.Scopes[0] != serviceBusScope {
		return azcore.AccessToken{}, errors.New("unexpected Azure Service Bus token scope")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return azcore.AccessToken{}, err
	}
	if c.token.ExpiresOn.After(time.Now().Add(5 * time.Minute)) {
		return c.token, nil
	}
	token, err := c.cli.GetToken(ctx, opts)
	if err != nil || token.Token == "" || !token.ExpiresOn.After(time.Now()) {
		// CLI diagnostics can include account details. Never forward them to IPC.
		if ctx.Err() != nil {
			return azcore.AccessToken{}, ctx.Err()
		}
		return azcore.AccessToken{}, errors.New("Microsoft Entra authentication failed. Make sure Azure CLI is on PATH and run az login")
	}
	c.token = token
	return token, nil
}

func (c busConnection) newClient() (*azservicebus.Client, error) {
	if c.credential != nil {
		return azservicebus.NewClient(c.namespace, c.credential, nil)
	}
	return azservicebus.NewClientFromConnectionString(c.connectionString, nil)
}

// Only SAS clients can be reused between operations.
var adminClientCache sync.Map // map[string]*admin.Client

func getAdminClient(c busConnection) (*admin.Client, error) {
	if c.credential != nil {
		return admin.NewClient(c.namespace, c.credential, nil)
	}
	if v, ok := adminClientCache.Load(c.connectionString); ok {
		return v.(*admin.Client), nil
	}
	client, err := admin.NewClientFromConnectionString(c.connectionString, nil)
	if err != nil {
		return nil, fmt.Errorf("admin client error: %w", err)
	}
	actual, _ := adminClientCache.LoadOrStore(c.connectionString, client)
	return actual.(*admin.Client), nil
}
