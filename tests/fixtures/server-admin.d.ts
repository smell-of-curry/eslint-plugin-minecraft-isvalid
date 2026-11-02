/**
 * Stub of `@minecraft/server-admin` for type-aware rule tests.
 * `AsyncTransferBeforeEvent` is not a real API — it exists so the rule is
 * proven to discover future `{@link DisconnectedError}` methods from docs,
 * not from a hardcoded class list.
 */
declare module '@minecraft/server-admin' {
  export class DisconnectedError extends Error {
    private constructor();
    readonly id: string;
  }

  export class AsyncPlayerJoinBeforeEvent {
    private constructor();
    readonly name: string;
    readonly persistentId: string;
    /**
     * @remarks
     * Will return true if the player is still waiting to join the world.
     * If they disconnect then it will return false.
     */
    isValid(): boolean;
    /**
     * @remarks
     * Call this to explicitly allow the player to join the server.
     *
     * @throws
     * {@link DisconnectedError}
     */
    allowJoin(): void;
    /**
     * @remarks
     * Call this to disallow the player from joining the server.
     *
     * @throws
     * {@link DisconnectedError}
     */
    disallowJoin(reason?: string): void;
    /**
     * @remarks
     * Deprecated. Disconnects a player who may try to join again.
     *
     * @throws
     * {@link DisconnectedError}
     */
    disconnect(reason?: string): void;
  }

  export class AsyncPlayerJoinBeforeEventSignal {
    private constructor();
    subscribe(
      callback: (arg: AsyncPlayerJoinBeforeEvent) => Promise<void>
    ): void;
  }

  /**
   * Stand-in for a future async callback whose methods throw once the
   * client has gone.
   */
  export class AsyncTransferBeforeEvent {
    private constructor();
    readonly destination: string;
    /** @remarks True while the client is still waiting on this callback. */
    isValid(): boolean;
    /** Safe read. This method does not throw when the client is gone. */
    label(): string;
    /**
     * @throws
     * {@link DisconnectedError}
     */
    accept(): void;
  }

  export const beforeEvents: {
    readonly asyncPlayerJoin: AsyncPlayerJoinBeforeEventSignal;
  };
}
