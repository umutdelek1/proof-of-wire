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
  101: {message:"NotFound"},
  102: {message:"WrongState"},
  103: {message:"UnknownBankKey"},
  104: {message:"BankKeyNotActive"},
  105: {message:"BadSignature"},
  106: {message:"Malformed"},
  107: {message:"WrongBeneficiary"},
  108: {message:"WrongAmount"},
  109: {message:"MissingReference"},
  110: {message:"PaymentBeforeTake"},
  111: {message:"PaymentTooLate"},
  112: {message:"TooEarly"},
  113: {message:"TooLate"},
  114: {message:"HashMismatch"},
  115: {message:"InvalidParams"},
  116: {message:"WrongPayer"},
  117: {message:"NotAllowed"},
  /**
   * UK: the bank-signed status is not a completed settlement.
   */
  118: {message:"NotSettled"},
  /**
   * No pending balance to withdraw for this address and token.
   */
  119: {message:"NothingOwed"}
}



export interface Escrow {
  amount: i128;
  buyer: Option<string>;
  /**
 * Challenge bond actually posted (0 when strict mode forced the reveal).
 */
cbond: i128;
  claim_hash: Option<Buffer>;
  claimed_at: u64;
  deadline: u64;
  /**
 * Fiat expected, in minor units (centavos for SPEI, pence for FPS).
 */
minor: i128;
  /**
 * sha256(salt || seller CLABE) and sha256(salt || buyer CLABE).
 */
payee_commit: Buffer;
  payer_commit: Option<Buffer>;
  /**
 * RAIL_SPEI or RAIL_FPS.
 */
rail: u32;
  reveal_by: u64;
  seller: string;
  status: Status;
  /**
 * Strict mode: if the seller stays silent through the window, the buyer must
 * still reveal the CEP (protects sellers who may be offline).
 */
strict: boolean;
  taken_at: u64;
  token: string;
}


export interface Params {
  /**
 * Buyer bond and seller challenge bond, in basis points of the amount.
 */
buyer_bond_bps: i128;
  challenge_bond_bps: i128;
  /**
 * PoW Engine: verifies the bank's signature and keeps the shared nullifier set.
 */
engine: string;
  /**
 * Issuer label the engine must report for SPEI receipts (e.g. MX_BANXICO).
 */
issuer: string;
  /**
 * Seconds the buyer has to reveal the CEP once challenged.
 */
reveal: u64;
  /**
 * Issuer label for UK Open Banking bank signing keys (e.g. GB_OB).
 */
uk_issuer: string;
  /**
 * Seconds the seller has to challenge a claim.
 */
window: u64;
}

export type Status = {tag: "Open", values: void} | {tag: "Taken", values: void} | {tag: "Claimed", values: void} | {tag: "Challenged", values: void} | {tag: "Released", values: void} | {tag: "Refunded", values: void};







export interface Client {
  /**
   * Construct and simulate a get transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  get: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Escrow>>>

  /**
   * Construct and simulate a open transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * `payee_commit` = sha256(salt || seller account): the CLABE for SPEI,
   * "SchemeName:Identification" (e.g. UK.OBIE.SortCodeAccountNumber:...) for FPS.
   */
  open: ({seller, token, amount, minor, rail, payee_commit, deadline, strict}: {seller: string, token: string, amount: i128, minor: i128, rail: u32, payee_commit: Buffer, deadline: u64, strict: boolean}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a owed transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pending payout that could not be delivered directly when an order settled.
   */
  owed: ({to, token}: {to: string, token: string}, options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a take transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The buyer commits to paying from their own account and posts a bond.
   */
  take: ({id, buyer, payer_commit}: {id: u64, buyer: string, payer_commit: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * "I paid": publishes only the hash of the CEP.
   */
  claim: ({id, cep_hash}: {id: u64, cep_hash: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a prove transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Reveal the claimed CEP (anyone may submit it). Also usable before a challenge
   * for an immediate release.
   */
  prove: ({id, key_id, msg, sig, salt}: {id: u64, key_id: Buffer, msg: Buffer, sig: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The windows, bonds and engine this escrow runs with.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Params>>

  /**
   * Construct and simulate a proven transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Whether order `id` was released via a bank-signed document (`prove`).
   */
  proven: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a refund transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Nobody took the order by the deadline, or the buyer never claimed (bond forfeited).
   */
  refund: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a confirm transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The seller saw the pesos arrive: release at once. Confirming after a challenge gives
   * the buyer the challenge bond too, so forcing a buyer to reveal is never free.
   */
  confirm: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a pays_to transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Does order `id` pay out for a transfer to `account`? A buyer must see `true` before paying:
   * a seller can name one account in the chat and commit to another in the contract, and then no
   * receipt would ever prove the payment. Only simulate this: a sent call publishes the account.
   */
  pays_to: ({id, account, salt}: {id: u64, account: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<boolean>>>

  /**
   * Construct and simulate a finalize transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone: settle an unchallenged claim after the window, or an unanswered challenge
   * after the reveal deadline.
   */
  finalize: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Status>>>

  /**
   * Construct and simulate a withdraw transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Pull a pending payout (all of it with `None`, or a partial `Some(amount)`)
   * after resolving whatever blocked the original transfer.
   */
  withdraw: ({to, token, amount}: {to: string, token: string, amount: Option<i128>}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a challenge transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The seller says the pesos never arrived; the buyer must now reveal the CEP.
   */
  challenge: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a reference transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What the buyer must write as the payment reference for order `id`, and nothing else
   * that looks like one. The seller should release only for a payment carrying it.
   */
  reference: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a keep_alive transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone: pay this contract's rent as far ahead as the network allows.
   */
  keep_alive: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {params}: {params: Params},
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
    return ContractClient.deploy({params}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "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",
        "AAAAAQAAAAAAAAAAAAAABlBhcmFtcwAAAAAABwAAAERCdXllciBib25kIGFuZCBzZWxsZXIgY2hhbGxlbmdlIGJvbmQsIGluIGJhc2lzIHBvaW50cyBvZiB0aGUgYW1vdW50LgAAAA5idXllcl9ib25kX2JwcwAAAAAACwAAAAAAAAASY2hhbGxlbmdlX2JvbmRfYnBzAAAAAAALAAAATVBvVyBFbmdpbmU6IHZlcmlmaWVzIHRoZSBiYW5rJ3Mgc2lnbmF0dXJlIGFuZCBrZWVwcyB0aGUgc2hhcmVkIG51bGxpZmllciBzZXQuAAAAAAAABmVuZ2luZQAAAAAAEwAAAEhJc3N1ZXIgbGFiZWwgdGhlIGVuZ2luZSBtdXN0IHJlcG9ydCBmb3IgU1BFSSByZWNlaXB0cyAoZS5nLiBNWF9CQU5YSUNPKS4AAAAGaXNzdWVyAAAAAAARAAAAOFNlY29uZHMgdGhlIGJ1eWVyIGhhcyB0byByZXZlYWwgdGhlIENFUCBvbmNlIGNoYWxsZW5nZWQuAAAABnJldmVhbAAAAAAABgAAAEBJc3N1ZXIgbGFiZWwgZm9yIFVLIE9wZW4gQmFua2luZyBiYW5rIHNpZ25pbmcga2V5cyAoZS5nLiBHQl9PQikuAAAACXVrX2lzc3VlcgAAAAAAABEAAAAsU2Vjb25kcyB0aGUgc2VsbGVyIGhhcyB0byBjaGFsbGVuZ2UgYSBjbGFpbS4AAAAGd2luZG93AAAAAAAG",
        "AAAAAgAAAAAAAAAAAAAABlN0YXR1cwAAAAAABgAAAAAAAAAAAAAABE9wZW4AAAAAAAAAAAAAAAVUYWtlbgAAAAAAAAAAAAAAAAAAB0NsYWltZWQAAAAAAAAAAAAAAAAKQ2hhbGxlbmdlZAAAAAAAAAAAAAAAAAAIUmVsZWFzZWQAAAAAAAAAAAAAAAhSZWZ1bmRlZA==",
        "AAAABQAAAAAAAAAAAAAABk9wZW5lZAAAAAAAAQAAAAZvcGVuZWQAAAAAAAgAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAAGc2VsbGVyAAAAAAATAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAAAAAAFbWlub3IAAAAAAAALAAAAAAAAAAAAAAAEcmFpbAAAAAQAAAAAAAAAAAAAAAhkZWFkbGluZQAAAAYAAAAAAAAAAAAAAAZzdHJpY3QAAAAAAAEAAAAAAAAAAg==",
        "AAAABQAAAFpUaGUgc2VsbGVyIG11c3QgbG9vayBhdCB0aGUgYmFuayBhY2NvdW50IG5vdzogc2lsZW5jZSB1bnRpbCBgY2hhbGxlbmdlX2J5YCBwYXlzIHRoZSBidXllci4AAAAAAAAAAAAHQ2xhaW1lZAAAAAABAAAAB2NsYWltZWQAAAAABAAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAZzZWxsZXIAAAAAABMAAAABAAAAAAAAAAhjZXBfaGFzaAAAA+4AAAAgAAAAAAAAAAAAAAAMY2hhbGxlbmdlX2J5AAAABgAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACFJlZnVuZGVkAAAAAQAAAAhyZWZ1bmRlZAAAAAIAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAAGc2VsbGVyAAAAAAATAAAAAQAAAAI=",
        "AAAABQAAAAAAAAAAAAAACFJlbGVhc2VkAAAAAQAAAAhyZWxlYXNlZAAAAAMAAAAAAAAAAmlkAAAAAAAGAAAAAQAAAAAAAAAFYnV5ZXIAAAAAAAATAAAAAQAAAChUaGUgYmFuayBkb2N1bWVudCB3YXMgc2hvd24gYW5kIGNoZWNrZWQuAAAABnByb3ZlbgAAAAAAAQAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAACVdpdGhkcmF3bgAAAAAAAAEAAAAJd2l0aGRyYXduAAAAAAAAAwAAAAAAAAACdG8AAAAAABMAAAABAAAAAAAAAAV0b2tlbgAAAAAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAADBUaGUgYnV5ZXIgbXVzdCBzaG93IHRoZSBkb2N1bWVudCBieSBgcmV2ZWFsX2J5YC4AAAAAAAAACkNoYWxsZW5nZWQAAAAAAAEAAAAKY2hhbGxlbmdlZAAAAAAAAwAAAAAAAAACaWQAAAAAAAYAAAABAAAAAAAAAAVidXllcgAAAAAAABMAAAABAAAAAAAAAAlyZXZlYWxfYnkAAAAAAAAGAAAAAAAAAAI=",
        "AAAAAAAAAAAAAAADZ2V0AAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAfQAAAABkVzY3JvdwAAAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAJJgcGF5ZWVfY29tbWl0YCA9IHNoYTI1NihzYWx0IHx8IHNlbGxlciBhY2NvdW50KTogdGhlIENMQUJFIGZvciBTUEVJLAoiU2NoZW1lTmFtZTpJZGVudGlmaWNhdGlvbiIgKGUuZy4gVUsuT0JJRS5Tb3J0Q29kZUFjY291bnROdW1iZXI6Li4uKSBmb3IgRlBTLgAAAAAABG9wZW4AAAAIAAAAAAAAAAZzZWxsZXIAAAAAABMAAAAAAAAABXRva2VuAAAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAAAAAAVtaW5vcgAAAAAAAAsAAAAAAAAABHJhaWwAAAAEAAAAAAAAAAxwYXllZV9jb21taXQAAAPuAAAAIAAAAAAAAAAIZGVhZGxpbmUAAAAGAAAAAAAAAAZzdHJpY3QAAAAAAAEAAAABAAAD6QAAAAYAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAEpQZW5kaW5nIHBheW91dCB0aGF0IGNvdWxkIG5vdCBiZSBkZWxpdmVyZWQgZGlyZWN0bHkgd2hlbiBhbiBvcmRlciBzZXR0bGVkLgAAAAAABG93ZWQAAAACAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAAAs=",
        "AAAAAAAAAERUaGUgYnV5ZXIgY29tbWl0cyB0byBwYXlpbmcgZnJvbSB0aGVpciBvd24gYWNjb3VudCBhbmQgcG9zdHMgYSBib25kLgAAAAR0YWtlAAAAAwAAAAAAAAACaWQAAAAAAAYAAAAAAAAABWJ1eWVyAAAAAAAAEwAAAAAAAAAMcGF5ZXJfY29tbWl0AAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAC0iSSBwYWlkIjogcHVibGlzaGVzIG9ubHkgdGhlIGhhc2ggb2YgdGhlIENFUC4AAAAAAAAFY2xhaW0AAAAAAAACAAAAAAAAAAJpZAAAAAAABgAAAAAAAAAIY2VwX2hhc2gAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAGdSZXZlYWwgdGhlIGNsYWltZWQgQ0VQIChhbnlvbmUgbWF5IHN1Ym1pdCBpdCkuIEFsc28gdXNhYmxlIGJlZm9yZSBhIGNoYWxsZW5nZQpmb3IgYW4gaW1tZWRpYXRlIHJlbGVhc2UuAAAAAAVwcm92ZQAAAAAAAAUAAAAAAAAAAmlkAAAAAAAGAAAAAAAAAAZrZXlfaWQAAAAAA+4AAAAgAAAAAAAAAANtc2cAAAAADgAAAAAAAAADc2lnAAAAAA4AAAAAAAAABHNhbHQAAAPuAAAAIAAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAADRUaGUgd2luZG93cywgYm9uZHMgYW5kIGVuZ2luZSB0aGlzIGVzY3JvdyBydW5zIHdpdGguAAAABmNvbmZpZwAAAAAAAAAAAAEAAAfQAAAABlBhcmFtcwAA",
        "AAAAAAAAAEVXaGV0aGVyIG9yZGVyIGBpZGAgd2FzIHJlbGVhc2VkIHZpYSBhIGJhbmstc2lnbmVkIGRvY3VtZW50IChgcHJvdmVgKS4AAAAAAAAGcHJvdmVuAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAB",
        "AAAAAAAAAFNOb2JvZHkgdG9vayB0aGUgb3JkZXIgYnkgdGhlIGRlYWRsaW5lLCBvciB0aGUgYnV5ZXIgbmV2ZXIgY2xhaW1lZCAoYm9uZCBmb3JmZWl0ZWQpLgAAAAAGcmVmdW5kAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAAAgAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAKJUaGUgc2VsbGVyIHNhdyB0aGUgcGVzb3MgYXJyaXZlOiByZWxlYXNlIGF0IG9uY2UuIENvbmZpcm1pbmcgYWZ0ZXIgYSBjaGFsbGVuZ2UgZ2l2ZXMKdGhlIGJ1eWVyIHRoZSBjaGFsbGVuZ2UgYm9uZCB0b28sIHNvIGZvcmNpbmcgYSBidXllciB0byByZXZlYWwgaXMgbmV2ZXIgZnJlZS4AAAAAAAdjb25maXJtAAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAARVEb2VzIG9yZGVyIGBpZGAgcGF5IG91dCBmb3IgYSB0cmFuc2ZlciB0byBgYWNjb3VudGA/IEEgYnV5ZXIgbXVzdCBzZWUgYHRydWVgIGJlZm9yZSBwYXlpbmc6CmEgc2VsbGVyIGNhbiBuYW1lIG9uZSBhY2NvdW50IGluIHRoZSBjaGF0IGFuZCBjb21taXQgdG8gYW5vdGhlciBpbiB0aGUgY29udHJhY3QsIGFuZCB0aGVuIG5vCnJlY2VpcHQgd291bGQgZXZlciBwcm92ZSB0aGUgcGF5bWVudC4gT25seSBzaW11bGF0ZSB0aGlzOiBhIHNlbnQgY2FsbCBwdWJsaXNoZXMgdGhlIGFjY291bnQuAAAAAAAAB3BheXNfdG8AAAAAAwAAAAAAAAACaWQAAAAAAAYAAAAAAAAAB2FjY291bnQAAAAADgAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAA+kAAAABAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAGxBbnlvbmU6IHNldHRsZSBhbiB1bmNoYWxsZW5nZWQgY2xhaW0gYWZ0ZXIgdGhlIHdpbmRvdywgb3IgYW4gdW5hbnN3ZXJlZCBjaGFsbGVuZ2UKYWZ0ZXIgdGhlIHJldmVhbCBkZWFkbGluZS4AAAAIZmluYWxpemUAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAH0AAAAAZTdGF0dXMAAAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAIJQdWxsIGEgcGVuZGluZyBwYXlvdXQgKGFsbCBvZiBpdCB3aXRoIGBOb25lYCwgb3IgYSBwYXJ0aWFsIGBTb21lKGFtb3VudClgKQphZnRlciByZXNvbHZpbmcgd2hhdGV2ZXIgYmxvY2tlZCB0aGUgb3JpZ2luYWwgdHJhbnNmZXIuAAAAAAAId2l0aGRyYXcAAAADAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAAAAAAZhbW91bnQAAAAAA+gAAAALAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAEtUaGUgc2VsbGVyIHNheXMgdGhlIHBlc29zIG5ldmVyIGFycml2ZWQ7IHRoZSBidXllciBtdXN0IG5vdyByZXZlYWwgdGhlIENFUC4AAAAACWNoYWxsZW5nZQAAAAAAAAEAAAAAAAAAAmlkAAAAAAAGAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAKJXaGF0IHRoZSBidXllciBtdXN0IHdyaXRlIGFzIHRoZSBwYXltZW50IHJlZmVyZW5jZSBmb3Igb3JkZXIgYGlkYCwgYW5kIG5vdGhpbmcgZWxzZQp0aGF0IGxvb2tzIGxpa2Ugb25lLiBUaGUgc2VsbGVyIHNob3VsZCByZWxlYXNlIG9ubHkgZm9yIGEgcGF5bWVudCBjYXJyeWluZyBpdC4AAAAAAAlyZWZlcmVuY2UAAAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAAQ",
        "AAAAAAAAAERBbnlvbmU6IHBheSB0aGlzIGNvbnRyYWN0J3MgcmVudCBhcyBmYXIgYWhlYWQgYXMgdGhlIG5ldHdvcmsgYWxsb3dzLgAAAAprZWVwX2FsaXZlAAAAAAAAAAAAAA==",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAEAAAAAAAAABnBhcmFtcwAAAAAH0AAAAAZQYXJhbXMAAAAAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    get: this.txFromJSON<Result<Escrow>>,
        open: this.txFromJSON<Result<u64>>,
        owed: this.txFromJSON<i128>,
        take: this.txFromJSON<Result<void>>,
        claim: this.txFromJSON<Result<void>>,
        prove: this.txFromJSON<Result<void>>,
        config: this.txFromJSON<Params>,
        proven: this.txFromJSON<boolean>,
        refund: this.txFromJSON<Result<void>>,
        confirm: this.txFromJSON<Result<void>>,
        pays_to: this.txFromJSON<Result<boolean>>,
        finalize: this.txFromJSON<Result<Status>>,
        withdraw: this.txFromJSON<Result<i128>>,
        challenge: this.txFromJSON<Result<void>>,
        reference: this.txFromJSON<string>,
        keep_alive: this.txFromJSON<null>
  }
}