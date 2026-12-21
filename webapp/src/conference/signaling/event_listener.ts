/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

import mitt, {type Emitter, type Handler} from 'mitt';

import type {SignalingSocket} from './socket';

interface NormalizedFrame {
    namespace: string;

    // Echoed by the server on replies to a command that carried one.
    transactionId?: number;
    payload: {action: string; [k: string]: unknown};
}

type Events = Record<string, NormalizedFrame>;

function snakeToCamel(s: string): string {
    return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

function normalize(raw: unknown): NormalizedFrame | null {
    if (typeof raw !== 'object' || raw === null) {
        return null;
    }
    const f = raw as {namespace?: unknown; transactionId?: unknown; payload?: unknown};
    if (typeof f.namespace !== 'string' || typeof f.payload !== 'object' || f.payload === null) {
        return null;
    }
    const transactionId = typeof f.transactionId === 'number' ? f.transactionId : undefined;
    const p = f.payload as Record<string, unknown>;

    // Generic errors are tagged by `error` alone, and their `message` is free text.
    if (f.namespace === 'error') {
        return typeof p.error === 'string' ? {namespace: f.namespace, transactionId, payload: {...p, action: snakeToCamel(p.error)}} : null;
    }
    const rawAction = p.action ?? p.message;
    if (typeof rawAction !== 'string') {
        return null;
    }
    const actionValue = snakeToCamel(rawAction);

    // Events carry their discriminant in `message`, commands in `action`;
    // both normalise to `action`.
    const normalizedPayload: {action: string; [k: string]: unknown} = {action: actionValue};
    for (const [key, value] of Object.entries(p)) {
        if (key === 'action' || key === 'message') {
            continue;
        }
        normalizedPayload[key] = value;
    }

    return {namespace: f.namespace, transactionId, payload: normalizedPayload};
}

export class EventListener {
    private readonly emitter: Emitter<Events>;
    private readonly onSocketMessage: (raw: unknown) => void;
    private readonly anyListeners = new Set<(msg: NormalizedFrame) => void>();

    constructor(private readonly socket: SignalingSocket) {
        this.emitter = mitt<Events>();
        this.onSocketMessage = (raw: unknown) => {
            const f = normalize(raw);
            if (!f) {
                return;
            }
            this.anyListeners.forEach((l) => l(f));
            this.emitter.emit(`${f.namespace}:${f.payload.action}`, f);
        };
        this.socket.on('message', this.onSocketMessage);
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    public on(namespace: string, action: string, handler: (payload: any, transactionId?: number) => void): () => void {
        const key = `${namespace}:${action}`;
        const wrapped: Handler<NormalizedFrame> = (frame) => handler(frame.payload, frame.transactionId);
        this.emitter.on(key, wrapped);
        return () => this.emitter.off(key, wrapped);
    }

    public onAny(handler: (msg: NormalizedFrame) => void): () => void {
        this.anyListeners.add(handler);
        return () => this.anyListeners.delete(handler);
    }

    public dispose(): void {
        this.socket.off('message', this.onSocketMessage);
        this.emitter.all.clear();
        this.anyListeners.clear();
    }
}
