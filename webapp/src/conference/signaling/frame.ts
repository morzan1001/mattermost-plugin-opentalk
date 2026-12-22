/*
 * SPDX-License-Identifier: EUPL-1.2
 * SPDX-FileCopyrightText: OpenTalk GmbH <mail@opentalk.eu>
 */

export interface SignalingFrame<TAction extends string = string, TPayload extends object = Record<string, unknown>> {
    namespace: string;
    transactionId?: number;
    payload: {action: TAction} & TPayload;
}

export function buildFrame<A extends string, P extends object>(namespace: string, action: A, payload: P, transactionId?: number): SignalingFrame<A, P> {
    return {
        namespace,
        ...(transactionId === undefined ? {} : {transactionId}),
        payload: {action, ...payload} as {action: A} & P,
    };
}
