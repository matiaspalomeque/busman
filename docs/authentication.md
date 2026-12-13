# Connection profiles

Open **Settings → Connections** to add a profile or edit its authentication method.

## Microsoft Entra ID

1. Install [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli) and run `az login` for the account that has access to the namespace. Check the active account with `az account show`.
2. Select **Microsoft Entra ID (Azure CLI)**. Enter a public Azure Service Bus namespace such as `orders-prod` or `orders-prod.servicebus.windows.net`.
3. Use **Test** to list queues, topics and subscriptions, then save the profile.

The Go worker uses [AzureCLICredential](https://pkg.go.dev/github.com/Azure/azure-sdk-for-go/sdk/azidentity#AzureCLICredential) with the active CLI account. A profile identifies the namespace. It does not pin an account or tenant. Check the active CLI account before making changes, especially after switching subscriptions. The worker shares a token only within an operation. Busman keeps Entra tokens out of the UI, saved profiles and exports.

**Test** requires permission to list entities. Success does not imply permission to receive, send or administer them. Use [Azure Service Bus roles and scopes](https://learn.microsoft.com/azure/service-bus-messaging/authenticate-application) to limit the account to the operations it needs. If Busman cannot authenticate, check that `az` is on the application's `PATH` and sign in again. Public Azure hostnames are required. Custom DNS names and sovereign clouds are unsupported for Entra profiles.

## Shared access signatures (SAS)

Choose **Connection string (SAS)** and paste the existing Service Bus connection string. Older profiles and exports default to SAS with writes enabled. Converting a SAS profile to Entra replaces its saved connection string with the public endpoint. Switching back requires entering the SAS connection string again.

## Read-only profiles

Enable **Read-only** for either authentication method. You can still browse, refresh counts, inspect properties, list subscription rules and read session state. Reading session state temporarily locks that session. Busman checks the saved profile before starting any change to messages, entities, rules or session state. Changing this setting does not stop operations already in progress.

The setting travels with encrypted profile exports. Anyone who can edit the profile can turn it off, so enforce required access restrictions through Azure permissions as well.
