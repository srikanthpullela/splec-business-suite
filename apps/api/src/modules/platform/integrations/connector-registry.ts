import { Inject, Injectable } from '@nestjs/common';
import { CONNECTORS, type Connector } from './connector';

/** Lookup of implemented connectors by provider key. */
@Injectable()
export class ConnectorRegistry {
  private readonly byKey = new Map<string, Connector>();

  constructor(@Inject(CONNECTORS) connectors: Connector[]) {
    for (const c of connectors) {
      if (c.provider.availability === 'coming_soon') throw new Error(`Connector ${c.key} is registered but marked coming_soon in the catalog`);
      this.byKey.set(c.key, c);
    }
  }

  /**
   * Registers a connector from another feature module (call from that module's `onModuleInit`).
   * Only providers that are not `coming_soon` in the shared catalog may be registered.
   */
  register(connector: Connector): void {
    if (connector.provider.availability === 'coming_soon') {
      throw new Error(`Connector ${connector.key} is marked coming_soon in the catalog`);
    }
    this.byKey.set(connector.key, connector);
  }

  get(key: string): Connector | undefined {
    return this.byKey.get(key);
  }

  has(key: string): boolean {
    return this.byKey.has(key);
  }

  keys(): string[] {
    return [...this.byKey.keys()];
  }
}
