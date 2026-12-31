/**
 * Real KMSClient with the gRPC stubs replaced. Mock tests preload
 * `@/libs/kms/client`, so the class is imported from kms-client.ts.
 */
import * as grpc from "@grpc/grpc-js";

import { KMSClient } from "@/libs/kms/kms-client";

export type RecordedUnaryCall = {
	method: string;
	request: Record<string, unknown>;
	metadata: grpc.Metadata;
};

type UnaryResult = Record<string, unknown> | Error;

type TransportHandler = (call: RecordedUnaryCall) => UnaryResult | Promise<UnaryResult>;

type StubHolder = {
	kmsStub: grpc.Client;
	sessionStub: grpc.Client;
	healthStub: grpc.Client;
	pkiStub: grpc.Client;
	vaultStub: grpc.Client;
};

function patchStub(stub: grpc.Client, handler: TransportHandler, calls: RecordedUnaryCall[]): grpc.Client {
	const target = stub as unknown as Record<string, unknown>;
	return new Proxy(target, {
		get(obj, prop, receiver) {
			if (typeof prop !== "string") {
				return Reflect.get(obj, prop, receiver);
			}
			if (prop === "close" || prop === "getChannel" || prop.startsWith("$")) {
				const value = Reflect.get(obj, prop, receiver);
				return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(obj) : value;
			}
			return (
				request: Record<string, unknown>,
				metadata: grpc.Metadata,
				_options: { deadline: Date },
				callback: (err: grpc.ServiceError | null, response?: unknown) => void,
			) => {
				const call = { method: prop, request, metadata };
				calls.push(call);
				Promise.resolve()
					.then(() => handler(call))
					.then(result => {
						if (result instanceof Error) {
							callback(result as grpc.ServiceError);
						} else {
							callback(null, result);
						}
					})
					.catch(error => {
						callback(error instanceof Error ? error as grpc.ServiceError : new Error(String(error)) as grpc.ServiceError);
					});
				return { on() { return undefined; } };
			};
		},
	}) as unknown as grpc.Client;
}

export function createRealKmsClientWithTransport(handler: TransportHandler): {
	client: KMSClient;
	calls: RecordedUnaryCall[];
	close: () => void;
} {
	const client = KMSClient.forTests();
	const holder = client as unknown as StubHolder;
	const originals = {
		kmsStub: holder.kmsStub,
		sessionStub: holder.sessionStub,
		healthStub: holder.healthStub,
		pkiStub: holder.pkiStub,
		vaultStub: holder.vaultStub,
	};
	const calls: RecordedUnaryCall[] = [];
	holder.kmsStub = patchStub(originals.kmsStub, handler, calls);
	holder.sessionStub = patchStub(originals.sessionStub, handler, calls);
	holder.vaultStub = patchStub(originals.vaultStub, handler, calls);
	return {
		client,
		calls,
		close: () => {
			originals.kmsStub.close();
			originals.sessionStub.close();
			originals.healthStub.close();
			originals.pkiStub.close();
			originals.vaultStub.close();
		},
	};
}

export function grpcStatusError(code: number, message: string): grpc.ServiceError {
	const error = new Error(message) as grpc.ServiceError;
	error.code = code;
	error.details = message;
	return error;
}

export function metadataValue(metadata: grpc.Metadata, key: string): string | undefined {
	const values = metadata.get(key);
	if (values.length === 0) return undefined;
	const value = values[0];
	return typeof value === "string" ? value : Buffer.from(value).toString("utf8");
}
