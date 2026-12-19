import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}




export const Errors = {
  1: {message:"UnknownKey"},
  2: {message:"KeyNotActive"},
  3: {message:"BadSignature"},
  4: {message:"Malformed"},
  5: {message:"AlreadyUsed"},
  6: {message:"NotAllowed"},
  7: {message:"InvalidParams"},
  8: {message:"KeyExists"}
}


export interface Proof {
  /**
 * sha256 of the signed bytes. It names these bytes, not the payment: a bank may sign
 * two documents about one payment.
 */
doc_hash: Buffer;
  issuer: string;
  key_id: Buffer;
  scheme: u32;
}


/**
 * Who runs the registry. Anyone can read it.
 */
export interface Config {
  admin: string;
  guardian: string;
  key_delay: u64;
  verifier: string;
}



export interface IssuerKey {
  active_from: u64;
  /**
 * Human label, e.g. MX_BANXICO, IN_NIC_IRP, GB_<bank>, SA_ZATCA.
 */
issuer: string;
  /**
 * RSA: modulus n (256 B). EC: uncompressed public key (65 B).
 */
material: Buffer;
  /**
 * RSA only: R^2 mod n for Montgomery (256 B). Empty for EC.
 */
r2: Buffer;
  scheme: u32;
}




export interface Client {
  /**
   * Construct and simulate a key transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  key: ({key_id}: {key_id: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Option<IssuerKey>>>

  /**
   * Construct and simulate a used transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Has `app` already used this document?
   */
  used: ({app, doc_hash}: {app: string, doc_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

  /**
   * Construct and simulate a verify transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Read-only check. Does not mark the document used.
   */
  verify: ({key_id, signed, sig}: {key_id: Buffer, signed: Buffer, sig: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Proof>>>

  /**
   * Construct and simulate a consume transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Verify and mark these exact signed bytes used for `app` (which must authorize).
   * Payment-level uniqueness is the application's responsibility.
   */
  consume: ({app, key_id, signed, sig}: {app: string, key_id: Buffer, signed: Buffer, sig: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Proof>>>

  /**
   * Construct and simulate a set_roles transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Replace the admin and the guardian. Both of the present ones must sign: a stolen admin key
   * cannot remove the guardian who would revoke its keys, and a stolen guardian key gains nothing.
   */
  set_roles: ({admin, guardian}: {admin: string, guardian: string}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a keep_alive transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone: pay the rent of this contract and of the RSA verifier, as far ahead as the network
   * allows. If nobody does, they are archived and the next caller pays to restore them; nothing
   * is lost and no used mark can be skipped.
   */
  keep_alive: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a revoke_key transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin or guardian.
   */
  revoke_key: ({by, key_id}: {by: string, key_id: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a propose_key transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin only. The key id is derived (sha256 of the key material), never chosen,
   * so apps can pin exact keys. Usable only after the delay.
   */
  propose_key: ({scheme, issuer, material, r2}: {scheme: u32, issuer: string, material: Buffer, r2: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Buffer>>>

  /**
   * Construct and simulate a keep_key_alive transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone may extend a registered bank key's persistent entry.
   */
  keep_key_alive: ({key_id}: {key_id: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, guardian, verifier, key_delay}: {admin: string, guardian: string, verifier: string, key_delay: u64},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({admin, guardian, verifier, key_delay}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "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",
        "AAAAAAAAAI1WZXJpZnkgYW5kIG1hcmsgdGhlc2UgZXhhY3Qgc2lnbmVkIGJ5dGVzIHVzZWQgZm9yIGBhcHBgICh3aGljaCBtdXN0IGF1dGhvcml6ZSkuClBheW1lbnQtbGV2ZWwgdW5pcXVlbmVzcyBpcyB0aGUgYXBwbGljYXRpb24ncyByZXNwb25zaWJpbGl0eS4AAAAAAAAHY29uc3VtZQAAAAAEAAAAAAAAAANhcHAAAAAAEwAAAAAAAAAGa2V5X2lkAAAAAAPuAAAAIAAAAAAAAAAGc2lnbmVkAAAAAAAOAAAAAAAAAANzaWcAAAAADgAAAAEAAAPpAAAH0AAAAAVQcm9vZgAAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAALlSZXBsYWNlIHRoZSBhZG1pbiBhbmQgdGhlIGd1YXJkaWFuLiBCb3RoIG9mIHRoZSBwcmVzZW50IG9uZXMgbXVzdCBzaWduOiBhIHN0b2xlbiBhZG1pbiBrZXkKY2Fubm90IHJlbW92ZSB0aGUgZ3VhcmRpYW4gd2hvIHdvdWxkIHJldm9rZSBpdHMga2V5cywgYW5kIGEgc3RvbGVuIGd1YXJkaWFuIGtleSBnYWlucyBub3RoaW5nLgAAAAAAAAlzZXRfcm9sZXMAAAAAAAACAAAAAAAAAAVhZG1pbgAAAAAAABMAAAAAAAAACGd1YXJkaWFuAAAAEwAAAAA=",
        "AAAAAAAAAN9BbnlvbmU6IHBheSB0aGUgcmVudCBvZiB0aGlzIGNvbnRyYWN0IGFuZCBvZiB0aGUgUlNBIHZlcmlmaWVyLCBhcyBmYXIgYWhlYWQgYXMgdGhlIG5ldHdvcmsKYWxsb3dzLiBJZiBub2JvZHkgZG9lcywgdGhleSBhcmUgYXJjaGl2ZWQgYW5kIHRoZSBuZXh0IGNhbGxlciBwYXlzIHRvIHJlc3RvcmUgdGhlbTsgbm90aGluZwppcyBsb3N0IGFuZCBubyB1c2VkIG1hcmsgY2FuIGJlIHNraXBwZWQuAAAAAAprZWVwX2FsaXZlAAAAAAAAAAAAAA==",
        "AAAAAAAAABJBZG1pbiBvciBndWFyZGlhbi4AAAAAAApyZXZva2Vfa2V5AAAAAAACAAAAAAAAAAJieQAAAAAAEwAAAAAAAAAGa2V5X2lkAAAAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIZBZG1pbiBvbmx5LiBUaGUga2V5IGlkIGlzIGRlcml2ZWQgKHNoYTI1NiBvZiB0aGUga2V5IG1hdGVyaWFsKSwgbmV2ZXIgY2hvc2VuLApzbyBhcHBzIGNhbiBwaW4gZXhhY3Qga2V5cy4gVXNhYmxlIG9ubHkgYWZ0ZXIgdGhlIGRlbGF5LgAAAAAAC3Byb3Bvc2Vfa2V5AAAAAAQAAAAAAAAABnNjaGVtZQAAAAAABAAAAAAAAAAGaXNzdWVyAAAAAAARAAAAAAAAAAhtYXRlcmlhbAAAAA4AAAAAAAAAAnIyAAAAAAAOAAAAAQAAA+kAAAPuAAAAIAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAE9gdmVyaWZpZXJgOiB0aGUgY29tcGFuaW9uIFJTQSBXQVNNLCBpbmNsdWRpbmcgYGNoZWNrX3JzYV9rZXlgIGZvciByZWdpc3RyYXRpb24uAAAAAA1fX2NvbnN0cnVjdG9yAAAAAAAABAAAAAAAAAAFYWRtaW4AAAAAAAATAAAAAAAAAAhndWFyZGlhbgAAABMAAAAAAAAACHZlcmlmaWVyAAAAEwAAAAAAAAAJa2V5X2RlbGF5AAAAAAAABgAAAAA=",
        "AAAAAAAAADtBbnlvbmUgbWF5IGV4dGVuZCBhIHJlZ2lzdGVyZWQgYmFuayBrZXkncyBwZXJzaXN0ZW50IGVudHJ5LgAAAAAOa2VlcF9rZXlfYWxpdmUAAAAAAAEAAAAAAAAABmtleV9pZAAAAAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA" ]),
      options
    )
  }
  public readonly fromJSON = {
    key: this.txFromJSON<Option<IssuerKey>>,
        used: this.txFromJSON<boolean>,
        config: this.txFromJSON<Config>,
        verify: this.txFromJSON<Result<Proof>>,
        consume: this.txFromJSON<Result<Proof>>,
        set_roles: this.txFromJSON<null>,
        keep_alive: this.txFromJSON<null>,
        revoke_key: this.txFromJSON<Result<void>>,
        propose_key: this.txFromJSON<Result<Buffer>>,
        keep_key_alive: this.txFromJSON<Result<void>>
  }
}