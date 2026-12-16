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
  1: {message:"NotFound"},
  3: {message:"UnknownBankKey"},
  4: {message:"BankKeyNotActive"},
  5: {message:"BadSignature"},
  6: {message:"Malformed"},
  7: {message:"WrongBeneficiary"},
  8: {message:"WrongAmount"},
  9: {message:"MissingReference"},
  10: {message:"PaymentBeforeRequest"},
  11: {message:"PaymentInFuture"},
  12: {message:"CepAlreadyUsed"},
  13: {message:"PaymentTooLate"},
  14: {message:"SlaNotOver"},
  15: {message:"InvalidParams"},
  16: {message:"WrongPayer"},
  17: {message:"Halted"},
  18: {message:"BondTooSmall"},
  19: {message:"AlreadySettled"},
  20: {message:"NotAllowed"},
  21: {message:"CapExceeded"}
}


export interface Stats {
  /**
 * Centavos burned whose payout defaulted and was covered by the bond.
 */
defaulted: i128;
  /**
 * Centavos minted against proven reserve deposits.
 */
minted: i128;
  /**
 * Centavos burned and still awaiting payout.
 */
open: i128;
  /**
 * Centavos of redemptions proven paid by the issuer.
 */
paid_out: i128;
}


export interface Config {
  /**
 * USDC (or other) SAC the issuer's redemption bond is held in.
 */
bond_token: string;
  /**
 * Most centavos that may be minted per UTC day: even a compromised bank key
 * or verifier can only create this much before the guardian reacts.
 */
daily_cap: i128;
  /**
 * PoW Engine: checks the Banxico signature and keeps the shared one-use set.
 * Bank keys live there, behind its delay and guardian: the stablecoin issuer
 * itself cannot add a "bank".
 */
engine: string;
  /**
 * Issuer label the engine must report (e.g. MX_BANXICO).
 */
issuer: string;
  /**
 * Bond-token units per peso centavo, set conservatively (see README).
 */
rate: i128;
  /**
 * The issuer's reserve CLABE (public: depositors pay into it).
 */
reserve_clabe: Buffer;
  /**
 * The stablecoin's SAC; this contract must be its admin.
 */
sac: string;
  /**
 * Seconds the issuer has to pay a redemption.
 */
sla: u64;
}


export interface Account {
  opened_at: u64;
  /**
 * sha256(salt || user's own CLABE): deposits must come from it, payouts go to it.
 */
payer_commit: Buffer;
  user: string;
}


export interface Redemption {
  account: u64;
  centavos: i128;
  deadline: u64;
  defaulted: boolean;
  opened_at: u64;
  settled: boolean;
}

export interface Client {
  /**
   * Construct and simulate a mint transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone may submit; tokens always go to the account's user, never to the
   * submitter, so copying a pending CEP gains nothing. Returns centavos minted.
   */
  mint: ({account, key_id, msg, sig, salt}: {account: u64, key_id: Buffer, msg: Buffer, sig: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a stats transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  stats: (options?: MethodOptions) => Promise<AssembledTransaction<Stats>>

  /**
   * Construct and simulate a halted transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  halted: (options?: MethodOptions) => Promise<AssembledTransaction<boolean>>

  /**
   * Construct and simulate a redeem transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The holder burns `units` and asks for pesos to their registered account.
   * Refused if the bond would no longer cover every open redemption.
   */
  redeem: ({account, units}: {account: u64, units: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<u64>>>

  /**
   * Construct and simulate a account transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  account: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Account>>>

  /**
   * Construct and simulate a post_bond transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  post_bond: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a redemption transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  redemption: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Redemption>>>

  /**
   * Construct and simulate a open_account transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The issuer approves a KYC'd depositor (admin auth) and the depositor binds
   * their Stellar address and their own bank account (user auth). The returned
   * id is the reference `MNT<id>` the depositor writes in the SPEI concepto.
   */
  open_account: ({user, payer_commit}: {user: string, payer_commit: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a prove_payout transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The issuer (or anyone) proves the payout with the CEP of the SPEI transfer
   * from the reserve to the holder's account, reference `RDM<id>`.
   */
  prove_payout: ({rid, key_id, msg, sig, salt}: {rid: u64, key_id: Buffer, msg: Buffer, sig: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim_default transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * After SLA + grace with no payout proof, anyone can trigger this: the holder
   * is paid from the bond and minting halts permanently.
   */
  claim_default: ({rid}: {rid: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a withdraw_bond transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Never after a default; never below what open redemptions need.
   */
  withdraw_bond: ({to, amount}: {to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {admin, cfg}: {admin: string, cfg: Config},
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
    return ContractClient.deploy({admin, cfg}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAFAAAAAAAAAAITm90Rm91bmQAAAABAAAAAAAAAA5Vbmtub3duQmFua0tleQAAAAAAAwAAAAAAAAAQQmFua0tleU5vdEFjdGl2ZQAAAAQAAAAAAAAADEJhZFNpZ25hdHVyZQAAAAUAAAAAAAAACU1hbGZvcm1lZAAAAAAAAAYAAAAAAAAAEFdyb25nQmVuZWZpY2lhcnkAAAAHAAAAAAAAAAtXcm9uZ0Ftb3VudAAAAAAIAAAAAAAAABBNaXNzaW5nUmVmZXJlbmNlAAAACQAAAAAAAAAUUGF5bWVudEJlZm9yZVJlcXVlc3QAAAAKAAAAAAAAAA9QYXltZW50SW5GdXR1cmUAAAAACwAAAAAAAAAOQ2VwQWxyZWFkeVVzZWQAAAAAAAwAAAAAAAAADlBheW1lbnRUb29MYXRlAAAAAAANAAAAAAAAAApTbGFOb3RPdmVyAAAAAAAOAAAAAAAAAA1JbnZhbGlkUGFyYW1zAAAAAAAADwAAAAAAAAAKV3JvbmdQYXllcgAAAAAAEAAAAAAAAAAGSGFsdGVkAAAAAAARAAAAAAAAAAxCb25kVG9vU21hbGwAAAASAAAAAAAAAA5BbHJlYWR5U2V0dGxlZAAAAAAAEwAAAAAAAAAKTm90QWxsb3dlZAAAAAAAFAAAAAAAAAALQ2FwRXhjZWVkZWQAAAAAFQ==",
        "AAAAAQAAAAAAAAAAAAAABVN0YXRzAAAAAAAABAAAAENDZW50YXZvcyBidXJuZWQgd2hvc2UgcGF5b3V0IGRlZmF1bHRlZCBhbmQgd2FzIGNvdmVyZWQgYnkgdGhlIGJvbmQuAAAAAAlkZWZhdWx0ZWQAAAAAAAALAAAAMENlbnRhdm9zIG1pbnRlZCBhZ2FpbnN0IHByb3ZlbiByZXNlcnZlIGRlcG9zaXRzLgAAAAZtaW50ZWQAAAAAAAsAAAAqQ2VudGF2b3MgYnVybmVkIGFuZCBzdGlsbCBhd2FpdGluZyBwYXlvdXQuAAAAAAAEb3BlbgAAAAsAAAAyQ2VudGF2b3Mgb2YgcmVkZW1wdGlvbnMgcHJvdmVuIHBhaWQgYnkgdGhlIGlzc3Vlci4AAAAAAAhwYWlkX291dAAAAAs=",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAACAAAADxVU0RDIChvciBvdGhlcikgU0FDIHRoZSBpc3N1ZXIncyByZWRlbXB0aW9uIGJvbmQgaXMgaGVsZCBpbi4AAAAKYm9uZF90b2tlbgAAAAAAEwAAAItNb3N0IGNlbnRhdm9zIHRoYXQgbWF5IGJlIG1pbnRlZCBwZXIgVVRDIGRheTogZXZlbiBhIGNvbXByb21pc2VkIGJhbmsga2V5Cm9yIHZlcmlmaWVyIGNhbiBvbmx5IGNyZWF0ZSB0aGlzIG11Y2ggYmVmb3JlIHRoZSBndWFyZGlhbiByZWFjdHMuAAAAAAlkYWlseV9jYXAAAAAAAAALAAAAsVBvVyBFbmdpbmU6IGNoZWNrcyB0aGUgQmFueGljbyBzaWduYXR1cmUgYW5kIGtlZXBzIHRoZSBzaGFyZWQgb25lLXVzZSBzZXQuCkJhbmsga2V5cyBsaXZlIHRoZXJlLCBiZWhpbmQgaXRzIGRlbGF5IGFuZCBndWFyZGlhbjogdGhlIHN0YWJsZWNvaW4gaXNzdWVyCml0c2VsZiBjYW5ub3QgYWRkIGEgImJhbmsiLgAAAAAAAAZlbmdpbmUAAAAAABMAAAA2SXNzdWVyIGxhYmVsIHRoZSBlbmdpbmUgbXVzdCByZXBvcnQgKGUuZy4gTVhfQkFOWElDTykuAAAAAAAGaXNzdWVyAAAAAAARAAAAQ0JvbmQtdG9rZW4gdW5pdHMgcGVyIHBlc28gY2VudGF2bywgc2V0IGNvbnNlcnZhdGl2ZWx5IChzZWUgUkVBRE1FKS4AAAAABHJhdGUAAAALAAAAPFRoZSBpc3N1ZXIncyByZXNlcnZlIENMQUJFIChwdWJsaWM6IGRlcG9zaXRvcnMgcGF5IGludG8gaXQpLgAAAA1yZXNlcnZlX2NsYWJlAAAAAAAADgAAADZUaGUgc3RhYmxlY29pbidzIFNBQzsgdGhpcyBjb250cmFjdCBtdXN0IGJlIGl0cyBhZG1pbi4AAAAAAANzYWMAAAAAEwAAACtTZWNvbmRzIHRoZSBpc3N1ZXIgaGFzIHRvIHBheSBhIHJlZGVtcHRpb24uAAAAAANzbGEAAAAABg==",
        "AAAAAQAAAAAAAAAAAAAAB0FjY291bnQAAAAAAwAAAAAAAAAJb3BlbmVkX2F0AAAAAAAABgAAAE9zaGEyNTYoc2FsdCB8fCB1c2VyJ3Mgb3duIENMQUJFKTogZGVwb3NpdHMgbXVzdCBjb21lIGZyb20gaXQsIHBheW91dHMgZ28gdG8gaXQuAAAAAAxwYXllcl9jb21taXQAAAPuAAAAIAAAAAAAAAAEdXNlcgAAABM=",
        "AAAAAQAAAAAAAAAAAAAAClJlZGVtcHRpb24AAAAAAAYAAAAAAAAAB2FjY291bnQAAAAABgAAAAAAAAAIY2VudGF2b3MAAAALAAAAAAAAAAhkZWFkbGluZQAAAAYAAAAAAAAACWRlZmF1bHRlZAAAAAAAAAEAAAAAAAAACW9wZW5lZF9hdAAAAAAAAAYAAAAAAAAAB3NldHRsZWQAAAAAAQ==",
        "AAAAAAAAAJNBbnlvbmUgbWF5IHN1Ym1pdDsgdG9rZW5zIGFsd2F5cyBnbyB0byB0aGUgYWNjb3VudCdzIHVzZXIsIG5ldmVyIHRvIHRoZQpzdWJtaXR0ZXIsIHNvIGNvcHlpbmcgYSBwZW5kaW5nIENFUCBnYWlucyBub3RoaW5nLiBSZXR1cm5zIGNlbnRhdm9zIG1pbnRlZC4AAAAABG1pbnQAAAAFAAAAAAAAAAdhY2NvdW50AAAAAAYAAAAAAAAABmtleV9pZAAAAAAD7gAAACAAAAAAAAAAA21zZwAAAAAOAAAAAAAAAANzaWcAAAAADgAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAFc3RhdHMAAAAAAAAAAAAAAQAAB9AAAAAFU3RhdHMAAAA=",
        "AAAAAAAAAAAAAAAGaGFsdGVkAAAAAAAAAAAAAQAAAAE=",
        "AAAAAAAAAIlUaGUgaG9sZGVyIGJ1cm5zIGB1bml0c2AgYW5kIGFza3MgZm9yIHBlc29zIHRvIHRoZWlyIHJlZ2lzdGVyZWQgYWNjb3VudC4KUmVmdXNlZCBpZiB0aGUgYm9uZCB3b3VsZCBubyBsb25nZXIgY292ZXIgZXZlcnkgb3BlbiByZWRlbXB0aW9uLgAAAAAAAAZyZWRlZW0AAAAAAAIAAAAAAAAAB2FjY291bnQAAAAABgAAAAAAAAAFdW5pdHMAAAAAAAALAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAHYWNjb3VudAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAH0AAAAAdBY2NvdW50AAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAAAAAAAAJcG9zdF9ib25kAAAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAAAAAAAAKcmVkZW1wdGlvbgAAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAB9AAAAAKUmVkZW1wdGlvbgAAAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAN5UaGUgaXNzdWVyIGFwcHJvdmVzIGEgS1lDJ2QgZGVwb3NpdG9yIChhZG1pbiBhdXRoKSBhbmQgdGhlIGRlcG9zaXRvciBiaW5kcwp0aGVpciBTdGVsbGFyIGFkZHJlc3MgYW5kIHRoZWlyIG93biBiYW5rIGFjY291bnQgKHVzZXIgYXV0aCkuIFRoZSByZXR1cm5lZAppZCBpcyB0aGUgcmVmZXJlbmNlIGBNTlQ8aWQ+YCB0aGUgZGVwb3NpdG9yIHdyaXRlcyBpbiB0aGUgU1BFSSBjb25jZXB0by4AAAAAAAxvcGVuX2FjY291bnQAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAMcGF5ZXJfY29tbWl0AAAD7gAAACAAAAABAAAABg==",
        "AAAAAAAAAIlUaGUgaXNzdWVyIChvciBhbnlvbmUpIHByb3ZlcyB0aGUgcGF5b3V0IHdpdGggdGhlIENFUCBvZiB0aGUgU1BFSSB0cmFuc2Zlcgpmcm9tIHRoZSByZXNlcnZlIHRvIHRoZSBob2xkZXIncyBhY2NvdW50LCByZWZlcmVuY2UgYFJETTxpZD5gLgAAAAAAAAxwcm92ZV9wYXlvdXQAAAAFAAAAAAAAAANyaWQAAAAABgAAAAAAAAAGa2V5X2lkAAAAAAPuAAAAIAAAAAAAAAADbXNnAAAAAA4AAAAAAAAAA3NpZwAAAAAOAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAADY2ZnAAAAB9AAAAAGQ29uZmlnAAAAAAAA",
        "AAAAAAAAAIBBZnRlciBTTEEgKyBncmFjZSB3aXRoIG5vIHBheW91dCBwcm9vZiwgYW55b25lIGNhbiB0cmlnZ2VyIHRoaXM6IHRoZSBob2xkZXIKaXMgcGFpZCBmcm9tIHRoZSBib25kIGFuZCBtaW50aW5nIGhhbHRzIHBlcm1hbmVudGx5LgAAAA1jbGFpbV9kZWZhdWx0AAAAAAAAAQAAAAAAAAADcmlkAAAAAAYAAAABAAAD6QAAAAsAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAD5OZXZlciBhZnRlciBhIGRlZmF1bHQ7IG5ldmVyIGJlbG93IHdoYXQgb3BlbiByZWRlbXB0aW9ucyBuZWVkLgAAAAAADXdpdGhkcmF3X2JvbmQAAAAAAAACAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==" ]),
      options
    )
  }
  public readonly fromJSON = {
    mint: this.txFromJSON<Result<i128>>,
        stats: this.txFromJSON<Stats>,
        halted: this.txFromJSON<boolean>,
        redeem: this.txFromJSON<Result<u64>>,
        account: this.txFromJSON<Result<Account>>,
        post_bond: this.txFromJSON<null>,
        redemption: this.txFromJSON<Result<Redemption>>,
        open_account: this.txFromJSON<u64>,
        prove_payout: this.txFromJSON<Result<void>>,
        claim_default: this.txFromJSON<Result<i128>>,
        withdraw_bond: this.txFromJSON<Result<void>>
  }
}