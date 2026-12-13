import type { Connection } from "../types";

/** Extracts the namespace hostname from an Azure Service Bus connection string. */
export function extractNamespace(connectionString: string): string {
  const match = connectionString.match(/Endpoint=sb:\/\/([^/;]+)/i);
  return match ? match[1] : connectionString;
}

/** Accept a public Azure namespace name or hostname, never credentials or a URL. */
export function azureCliEndpoint(input: string): string | null {
  const host = input.trim().toLowerCase();
  const match = /^([a-z][a-z0-9-]{4,48}[a-z0-9])(?:\.servicebus\.windows\.net)?$/.exec(host);
  return match ? `Endpoint=sb://${match[1]}.servicebus.windows.net/;` : null;
}

export function groupConnections(connections: Connection[]) {
  const environments = new Map<string, Connection[]>([["prod", []], ["staging", []], ["dev", []]]);
  const other: Connection[] = [];
  for (const connection of connections) {
    const group = environments.get(connection.environment ?? "") ?? other;
    group.push(connection);
  }
  environments.set("", other);
  return Array.from(environments, ([key, items]) => ({ key, items })).filter(({ items }) => items.length > 0);
}
