declare module 'node-windows' {
  import { EventEmitter } from 'node:events';

  export interface ServiceConfig {
    name: string;
    description?: string;
    script: string;
    workingDirectory?: string;
    execPath?: string;
    wait?: number;
    grow?: number;
    maxRetries?: number;
    maxRestarts?: number;
    abortOnError?: boolean;
    env?: Array<{ name: string; value: string }>;
  }

  export class Service extends EventEmitter {
    readonly exists: boolean;
    constructor(config: ServiceConfig);
    install(): void;
    uninstall(): void;
    start(): void;
    stop(): void;
    restart(): void;
  }
}

