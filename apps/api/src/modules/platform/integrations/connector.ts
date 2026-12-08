import type { ConnectIntegrationInput, ConnectIntegrationResultDto, IntegrationProvider } from '@splec/shared';

export interface ConnectorHealth {
  ok: boolean;
  message?: string;
}

/**
 * Contract every third-party connector implements. Credentials are always encrypted with
 * `CryptoService.encrypt` before being stored in `integration_connections.credentials_enc`
 * and are never returned to clients. Only connectors registered in the `ConnectorRegistry`
 * (and marked `available` in the shared catalog) can be connected.
 */
export interface Connector {
  readonly key: string;
  readonly provider: IntegrationProvider;
  /** Starts or completes a connection for the tenant (OAuth redirect, API key validation, …). */
  connect(tenantId: string, input: ConnectIntegrationInput): Promise<ConnectIntegrationResultDto>;
  /** Revokes the remote grant (best effort) and deletes stored credentials. */
  disconnect(connectionId: string): Promise<void>;
  /** Pulls changes from the provider. */
  sync?(connectionId: string): Promise<void>;
  /** Handles an inbound (provider → Elqyra) webhook after signature verification. */
  handleWebhook?(connectionId: string, headers: Record<string, string>, rawBody: string): Promise<void>;
  healthCheck?(connectionId: string): Promise<ConnectorHealth>;
}

export const CONNECTORS = Symbol('SPLEC_CONNECTORS');
