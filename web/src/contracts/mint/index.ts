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





/**
 * A bond withdrawal the admin has announced.
 */
export interface Exit {
  amount: i128;
  from: u64;
  until: u64;
}

export const Errors = {
  101: {message:"NotFound"},
  103: {message:"UnknownBankKey"},
  104: {message:"BankKeyNotActive"},
  105: {message:"BadSignature"},
  106: {message:"Malformed"},
  107: {message:"WrongBeneficiary"},
  108: {message:"WrongAmount"},
  109: {message:"MissingReference"},
  110: {message:"PaymentBeforeRequest"},
  111: {message:"PaymentInFuture"},
  112: {message:"CepAlreadyUsed"},
  113: {message:"PaymentTooLate"},
  114: {message:"SlaNotOver"},
  115: {message:"InvalidParams"},
  116: {message:"WrongPayer"},
  117: {message:"Halted"},
  118: {message:"BondTooSmall"},
  119: {message:"AlreadySettled"},
  120: {message:"NotAllowed"},
  121: {message:"CapExceeded"},
  /**
   * No matching withdrawal announcement, or its notice (or the halt) is not over.
   */
  122: {message:"NoticeNotOver"}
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
 * Most centavos that may be minted in any 24 hours: even a compromised bank key
 * or verifier can only create this much before the guardian reacts.
 */
daily_cap: i128;
  /**
 * PoW Engine: checks the bank's signature and keeps the shared one-use set.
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
  /**
 * A redemption to this account has defaulted before. It is still paid from the bond, but
 * it cannot halt the mint a second time.
 */
defaulted: boolean;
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
   * Construct and simulate a config transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What a holder should read before trusting this mint: reserve account, SLA, rate, cap, bond
   * token and engine. None of it can change.
   */
  config: (options?: MethodOptions) => Promise<AssembledTransaction<Config>>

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
   * Construct and simulate a resume transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin: minting may restart a week after it halted, if the bond is at or above the floor
   * (which covers every open redemption in full). Minting still needs real deposits.
   */
  resume: (options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a account transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  account: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Account>>>

  /**
   * Construct and simulate a announced transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The announced bond withdrawal, if any.
   */
  announced: (options?: MethodOptions) => Promise<AssembledTransaction<Option<Exit>>>

  /**
   * Construct and simulate a post_bond transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  post_bond: ({from, amount}: {from: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a bond_floor transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The least the bond may hold right now.
   */
  bond_floor: (options?: MethodOptions) => Promise<AssembledTransaction<i128>>

  /**
   * Construct and simulate a keep_alive transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Anyone: pay this contract's rent as far ahead as the network allows.
   */
  keep_alive: (options?: MethodOptions) => Promise<AssembledTransaction<null>>

  /**
   * Construct and simulate a redemption transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  redemption: ({id}: {id: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Redemption>>>

  /**
   * Construct and simulate a open_account transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The issuer approves a KYC'd depositor (admin auth) and the depositor binds
   * their Stellar address and their own bank account (user auth). Before signing, the
   * issuer must check off-chain that `payer_commit` opens to an account it can pay: a
   * redemption it cannot pay and prove is a default. The depositor writes
   * `deposit_reference(id)` in the SPEI concepto.
   */
  open_account: ({user, payer_commit}: {user: string, payer_commit: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<u64>>

  /**
   * Construct and simulate a prove_payout transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The issuer (or anyone) proves the payout with the CEP of the SPEI transfer
   * from the reserve to the holder's account, reference `payout_reference(rid)`.
   */
  prove_payout: ({rid, key_id, msg, sig, salt}: {rid: u64, key_id: Buffer, msg: Buffer, sig: Buffer, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a claim_default transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * After SLA + grace with no payout proof, anyone can trigger this: the holder
   * is paid from the bond and minting halts (see `resume`).
   */
  claim_default: ({rid}: {rid: u64}, options?: MethodOptions) => Promise<AssembledTransaction<Result<i128>>>

  /**
   * Construct and simulate a withdraw_bond transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin: make the announced withdrawal, once. Never while halted, never below the floor.
   */
  withdraw_bond: ({to, amount}: {to: string, amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<void>>>

  /**
   * Construct and simulate a payout_reference transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  payout_reference: ({rid}: {rid: u64}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a deposit_reference transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * What a depositor writes in the SPEI concepto, and what the issuer writes in a payout.
   */
  deposit_reference: ({account}: {account: u64}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a announce_withdrawal transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Admin: announce a withdrawal. It can be made only after the notice, which is longer than a
   * redemption takes, and only during the week after it.
   */
  announce_withdrawal: ({amount}: {amount: i128}, options?: MethodOptions) => Promise<AssembledTransaction<Result<Exit>>>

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
      new ContractSpec([ "AAAAAQAAACpBIGJvbmQgd2l0aGRyYXdhbCB0aGUgYWRtaW4gaGFzIGFubm91bmNlZC4AAAAAAAAAAAAERXhpdAAAAAMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAEZnJvbQAAAAYAAAAAAAAABXVudGlsAAAAAAAABg==",
        "AAAABAAAAAAAAAAAAAAABUVycm9yAAAAAAAAFQAAAAAAAAAITm90Rm91bmQAAABlAAAAAAAAAA5Vbmtub3duQmFua0tleQAAAAAAZwAAAAAAAAAQQmFua0tleU5vdEFjdGl2ZQAAAGgAAAAAAAAADEJhZFNpZ25hdHVyZQAAAGkAAAAAAAAACU1hbGZvcm1lZAAAAAAAAGoAAAAAAAAAEFdyb25nQmVuZWZpY2lhcnkAAABrAAAAAAAAAAtXcm9uZ0Ftb3VudAAAAABsAAAAAAAAABBNaXNzaW5nUmVmZXJlbmNlAAAAbQAAAAAAAAAUUGF5bWVudEJlZm9yZVJlcXVlc3QAAABuAAAAAAAAAA9QYXltZW50SW5GdXR1cmUAAAAAbwAAAAAAAAAOQ2VwQWxyZWFkeVVzZWQAAAAAAHAAAAAAAAAADlBheW1lbnRUb29MYXRlAAAAAABxAAAAAAAAAApTbGFOb3RPdmVyAAAAAAByAAAAAAAAAA1JbnZhbGlkUGFyYW1zAAAAAAAAcwAAAAAAAAAKV3JvbmdQYXllcgAAAAAAdAAAAAAAAAAGSGFsdGVkAAAAAAB1AAAAAAAAAAxCb25kVG9vU21hbGwAAAB2AAAAAAAAAA5BbHJlYWR5U2V0dGxlZAAAAAAAdwAAAAAAAAAKTm90QWxsb3dlZAAAAAAAeAAAAAAAAAALQ2FwRXhjZWVkZWQAAAAAeQAAAE1ObyBtYXRjaGluZyB3aXRoZHJhd2FsIGFubm91bmNlbWVudCwgb3IgaXRzIG5vdGljZSAob3IgdGhlIGhhbHQpIGlzIG5vdCBvdmVyLgAAAAAAAA1Ob3RpY2VOb3RPdmVyAAAAAAAAeg==",
        "AAAAAQAAAAAAAAAAAAAABVN0YXRzAAAAAAAABAAAAENDZW50YXZvcyBidXJuZWQgd2hvc2UgcGF5b3V0IGRlZmF1bHRlZCBhbmQgd2FzIGNvdmVyZWQgYnkgdGhlIGJvbmQuAAAAAAlkZWZhdWx0ZWQAAAAAAAALAAAAMENlbnRhdm9zIG1pbnRlZCBhZ2FpbnN0IHByb3ZlbiByZXNlcnZlIGRlcG9zaXRzLgAAAAZtaW50ZWQAAAAAAAsAAAAqQ2VudGF2b3MgYnVybmVkIGFuZCBzdGlsbCBhd2FpdGluZyBwYXlvdXQuAAAAAAAEb3BlbgAAAAsAAAAyQ2VudGF2b3Mgb2YgcmVkZW1wdGlvbnMgcHJvdmVuIHBhaWQgYnkgdGhlIGlzc3Vlci4AAAAAAAhwYWlkX291dAAAAAs=",
        "AAAAAQAAAAAAAAAAAAAABkNvbmZpZwAAAAAACAAAADxVU0RDIChvciBvdGhlcikgU0FDIHRoZSBpc3N1ZXIncyByZWRlbXB0aW9uIGJvbmQgaXMgaGVsZCBpbi4AAAAKYm9uZF90b2tlbgAAAAAAEwAAAI9Nb3N0IGNlbnRhdm9zIHRoYXQgbWF5IGJlIG1pbnRlZCBpbiBhbnkgMjQgaG91cnM6IGV2ZW4gYSBjb21wcm9taXNlZCBiYW5rIGtleQpvciB2ZXJpZmllciBjYW4gb25seSBjcmVhdGUgdGhpcyBtdWNoIGJlZm9yZSB0aGUgZ3VhcmRpYW4gcmVhY3RzLgAAAAAJZGFpbHlfY2FwAAAAAAAACwAAALBQb1cgRW5naW5lOiBjaGVja3MgdGhlIGJhbmsncyBzaWduYXR1cmUgYW5kIGtlZXBzIHRoZSBzaGFyZWQgb25lLXVzZSBzZXQuCkJhbmsga2V5cyBsaXZlIHRoZXJlLCBiZWhpbmQgaXRzIGRlbGF5IGFuZCBndWFyZGlhbjogdGhlIHN0YWJsZWNvaW4gaXNzdWVyCml0c2VsZiBjYW5ub3QgYWRkIGEgImJhbmsiLgAAAAZlbmdpbmUAAAAAABMAAAA2SXNzdWVyIGxhYmVsIHRoZSBlbmdpbmUgbXVzdCByZXBvcnQgKGUuZy4gTVhfQkFOWElDTykuAAAAAAAGaXNzdWVyAAAAAAARAAAAQ0JvbmQtdG9rZW4gdW5pdHMgcGVyIHBlc28gY2VudGF2bywgc2V0IGNvbnNlcnZhdGl2ZWx5IChzZWUgUkVBRE1FKS4AAAAABHJhdGUAAAALAAAAPFRoZSBpc3N1ZXIncyByZXNlcnZlIENMQUJFIChwdWJsaWM6IGRlcG9zaXRvcnMgcGF5IGludG8gaXQpLgAAAA1yZXNlcnZlX2NsYWJlAAAAAAAADgAAADZUaGUgc3RhYmxlY29pbidzIFNBQzsgdGhpcyBjb250cmFjdCBtdXN0IGJlIGl0cyBhZG1pbi4AAAAAAANzYWMAAAAAEwAAACtTZWNvbmRzIHRoZSBpc3N1ZXIgaGFzIHRvIHBheSBhIHJlZGVtcHRpb24uAAAAAANzbGEAAAAABg==",
        "AAAABQAAAAAAAAAAAAAABk1pbnRlZAAAAAAAAQAAAAZtaW50ZWQAAAAAAAIAAAAAAAAAB2FjY291bnQAAAAABgAAAAEAAAAAAAAACGNlbnRhdm9zAAAACwAAAAAAAAAC",
        "AAAAAQAAAAAAAAAAAAAAB0FjY291bnQAAAAABAAAAH1BIHJlZGVtcHRpb24gdG8gdGhpcyBhY2NvdW50IGhhcyBkZWZhdWx0ZWQgYmVmb3JlLiBJdCBpcyBzdGlsbCBwYWlkIGZyb20gdGhlIGJvbmQsIGJ1dAppdCBjYW5ub3QgaGFsdCB0aGUgbWludCBhIHNlY29uZCB0aW1lLgAAAAAAAAlkZWZhdWx0ZWQAAAAAAAABAAAAAAAAAAlvcGVuZWRfYXQAAAAAAAAGAAAAT3NoYTI1NihzYWx0IHx8IHVzZXIncyBvd24gQ0xBQkUpOiBkZXBvc2l0cyBtdXN0IGNvbWUgZnJvbSBpdCwgcGF5b3V0cyBnbyB0byBpdC4AAAAADHBheWVyX2NvbW1pdAAAA+4AAAAgAAAAAAAAAAR1c2VyAAAAEw==",
        "AAAABQAAAAAAAAAAAAAAB1BhaWRPdXQAAAAAAQAAAAhwYWlkX291dAAAAAIAAAAAAAAAA3JpZAAAAAAGAAAAAQAAAAAAAAAIY2VudGF2b3MAAAALAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAAB1Jlc3VtZWQAAAAAAQAAAAdyZXN1bWVkAAAAAAAAAAAC",
        "AAAABQAAAEdUaGUgaXNzdWVyIG93ZXMgYGNlbnRhdm9zYCBwZXNvcyB0byB0aGlzIGFjY291bnQsIHByb3ZlbiBieSBgZGVhZGxpbmVgLgAAAAAAAAAACFJlZGVlbWVkAAAAAQAAAAhyZWRlZW1lZAAAAAQAAAAAAAAAA3JpZAAAAAAGAAAAAQAAAAAAAAAHYWNjb3VudAAAAAAGAAAAAQAAAAAAAAAIY2VudGF2b3MAAAALAAAAAAAAAAAAAAAIZGVhZGxpbmUAAAAGAAAAAAAAAAI=",
        "AAAABQAAAAAAAAAAAAAACURlZmF1bHRlZAAAAAAAAAEAAAAJZGVmYXVsdGVkAAAAAAAABAAAAAAAAAADcmlkAAAAAAYAAAABAAAAAAAAAAdhY2NvdW50AAAAAAYAAAABAAAAJEJvbmQtdG9rZW4gdW5pdHMgcGFpZCB0byB0aGUgaG9sZGVyLgAAAARwYWlkAAAACwAAAAAAAAAlTWludGluZyBpcyBoYWx0ZWQgYWZ0ZXIgdGhpcyBkZWZhdWx0LgAAAAAAAAZoYWx0ZWQAAAAAAAEAAAAAAAAAAg==",
        "AAAAAQAAAAAAAAAAAAAAClJlZGVtcHRpb24AAAAAAAYAAAAAAAAAB2FjY291bnQAAAAABgAAAAAAAAAIY2VudGF2b3MAAAALAAAAAAAAAAhkZWFkbGluZQAAAAYAAAAAAAAACWRlZmF1bHRlZAAAAAAAAAEAAAAAAAAACW9wZW5lZF9hdAAAAAAAAAYAAAAAAAAAB3NldHRsZWQAAAAAAQ==",
        "AAAABQAAAAAAAAAAAAAACkJvbmRQb3N0ZWQAAAAAAAEAAAALYm9uZF9wb3N0ZWQAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAAAAAAAAg==",
        "AAAABQAAAAAAAAAAAAAADUFjY291bnRPcGVuZWQAAAAAAAABAAAADmFjY291bnRfb3BlbmVkAAAAAAACAAAAAAAAAAdhY2NvdW50AAAAAAYAAAABAAAAAAAAAAR1c2VyAAAAEwAAAAEAAAAC",
        "AAAABQAAAAAAAAAAAAAADUJvbmRXaXRoZHJhd24AAAAAAAABAAAADmJvbmRfd2l0aGRyYXduAAAAAAACAAAAAAAAAAJ0bwAAAAAAEwAAAAEAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAC",
        "AAAABQAAAAAAAAAAAAAAEUJvbmRFeGl0QW5ub3VuY2VkAAAAAAAAAQAAABNib25kX2V4aXRfYW5ub3VuY2VkAAAAAAMAAAAAAAAABmFtb3VudAAAAAAACwAAAAAAAAAAAAAABGZyb20AAAAGAAAAAAAAAAAAAAAFdW50aWwAAAAAAAAGAAAAAAAAAAI=",
        "AAAAAAAAAJNBbnlvbmUgbWF5IHN1Ym1pdDsgdG9rZW5zIGFsd2F5cyBnbyB0byB0aGUgYWNjb3VudCdzIHVzZXIsIG5ldmVyIHRvIHRoZQpzdWJtaXR0ZXIsIHNvIGNvcHlpbmcgYSBwZW5kaW5nIENFUCBnYWlucyBub3RoaW5nLiBSZXR1cm5zIGNlbnRhdm9zIG1pbnRlZC4AAAAABG1pbnQAAAAFAAAAAAAAAAdhY2NvdW50AAAAAAYAAAAAAAAABmtleV9pZAAAAAAD7gAAACAAAAAAAAAAA21zZwAAAAAOAAAAAAAAAANzaWcAAAAADgAAAAAAAAAEc2FsdAAAA+4AAAAgAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAFc3RhdHMAAAAAAAAAAAAAAQAAB9AAAAAFU3RhdHMAAAA=",
        "AAAAAAAAAINXaGF0IGEgaG9sZGVyIHNob3VsZCByZWFkIGJlZm9yZSB0cnVzdGluZyB0aGlzIG1pbnQ6IHJlc2VydmUgYWNjb3VudCwgU0xBLCByYXRlLCBjYXAsIGJvbmQKdG9rZW4gYW5kIGVuZ2luZS4gTm9uZSBvZiBpdCBjYW4gY2hhbmdlLgAAAAAGY29uZmlnAAAAAAAAAAAAAQAAB9AAAAAGQ29uZmlnAAA=",
        "AAAAAAAAAAAAAAAGaGFsdGVkAAAAAAAAAAAAAQAAAAE=",
        "AAAAAAAAAIlUaGUgaG9sZGVyIGJ1cm5zIGB1bml0c2AgYW5kIGFza3MgZm9yIHBlc29zIHRvIHRoZWlyIHJlZ2lzdGVyZWQgYWNjb3VudC4KUmVmdXNlZCBpZiB0aGUgYm9uZCB3b3VsZCBubyBsb25nZXIgY292ZXIgZXZlcnkgb3BlbiByZWRlbXB0aW9uLgAAAAAAAAZyZWRlZW0AAAAAAAIAAAAAAAAAB2FjY291bnQAAAAABgAAAAAAAAAFdW5pdHMAAAAAAAALAAAAAQAAA+kAAAAGAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAKhBZG1pbjogbWludGluZyBtYXkgcmVzdGFydCBhIHdlZWsgYWZ0ZXIgaXQgaGFsdGVkLCBpZiB0aGUgYm9uZCBpcyBhdCBvciBhYm92ZSB0aGUgZmxvb3IKKHdoaWNoIGNvdmVycyBldmVyeSBvcGVuIHJlZGVtcHRpb24gaW4gZnVsbCkuIE1pbnRpbmcgc3RpbGwgbmVlZHMgcmVhbCBkZXBvc2l0cy4AAAAGcmVzdW1lAAAAAAAAAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAHYWNjb3VudAAAAAABAAAAAAAAAAJpZAAAAAAABgAAAAEAAAPpAAAH0AAAAAdBY2NvdW50AAAAB9AAAAAFRXJyb3IAAAA=",
        "AAAAAAAAACZUaGUgYW5ub3VuY2VkIGJvbmQgd2l0aGRyYXdhbCwgaWYgYW55LgAAAAAACWFubm91bmNlZAAAAAAAAAAAAAABAAAD6AAAB9AAAAAERXhpdA==",
        "AAAAAAAAAAAAAAAJcG9zdF9ib25kAAAAAAAAAgAAAAAAAAAEZnJvbQAAABMAAAAAAAAABmFtb3VudAAAAAAACwAAAAA=",
        "AAAAAAAAACZUaGUgbGVhc3QgdGhlIGJvbmQgbWF5IGhvbGQgcmlnaHQgbm93LgAAAAAACmJvbmRfZmxvb3IAAAAAAAAAAAABAAAACw==",
        "AAAAAAAAAERBbnlvbmU6IHBheSB0aGlzIGNvbnRyYWN0J3MgcmVudCBhcyBmYXIgYWhlYWQgYXMgdGhlIG5ldHdvcmsgYWxsb3dzLgAAAAprZWVwX2FsaXZlAAAAAAAAAAAAAA==",
        "AAAAAAAAAAAAAAAKcmVkZW1wdGlvbgAAAAAAAQAAAAAAAAACaWQAAAAAAAYAAAABAAAD6QAAB9AAAAAKUmVkZW1wdGlvbgAAAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAWJUaGUgaXNzdWVyIGFwcHJvdmVzIGEgS1lDJ2QgZGVwb3NpdG9yIChhZG1pbiBhdXRoKSBhbmQgdGhlIGRlcG9zaXRvciBiaW5kcwp0aGVpciBTdGVsbGFyIGFkZHJlc3MgYW5kIHRoZWlyIG93biBiYW5rIGFjY291bnQgKHVzZXIgYXV0aCkuIEJlZm9yZSBzaWduaW5nLCB0aGUKaXNzdWVyIG11c3QgY2hlY2sgb2ZmLWNoYWluIHRoYXQgYHBheWVyX2NvbW1pdGAgb3BlbnMgdG8gYW4gYWNjb3VudCBpdCBjYW4gcGF5OiBhCnJlZGVtcHRpb24gaXQgY2Fubm90IHBheSBhbmQgcHJvdmUgaXMgYSBkZWZhdWx0LiBUaGUgZGVwb3NpdG9yIHdyaXRlcwpgZGVwb3NpdF9yZWZlcmVuY2UoaWQpYCBpbiB0aGUgU1BFSSBjb25jZXB0by4AAAAAAAxvcGVuX2FjY291bnQAAAACAAAAAAAAAAR1c2VyAAAAEwAAAAAAAAAMcGF5ZXJfY29tbWl0AAAD7gAAACAAAAABAAAABg==",
        "AAAAAAAAAJdUaGUgaXNzdWVyIChvciBhbnlvbmUpIHByb3ZlcyB0aGUgcGF5b3V0IHdpdGggdGhlIENFUCBvZiB0aGUgU1BFSSB0cmFuc2Zlcgpmcm9tIHRoZSByZXNlcnZlIHRvIHRoZSBob2xkZXIncyBhY2NvdW50LCByZWZlcmVuY2UgYHBheW91dF9yZWZlcmVuY2UocmlkKWAuAAAAAAxwcm92ZV9wYXlvdXQAAAAFAAAAAAAAAANyaWQAAAAABgAAAAAAAAAGa2V5X2lkAAAAAAPuAAAAIAAAAAAAAAADbXNnAAAAAA4AAAAAAAAAA3NpZwAAAAAOAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAD6QAAAAIAAAfQAAAABUVycm9yAAAA",
        "AAAAAAAAAAAAAAANX19jb25zdHJ1Y3RvcgAAAAAAAAIAAAAAAAAABWFkbWluAAAAAAAAEwAAAAAAAAADY2ZnAAAAB9AAAAAGQ29uZmlnAAAAAAAA",
        "AAAAAAAAAINBZnRlciBTTEEgKyBncmFjZSB3aXRoIG5vIHBheW91dCBwcm9vZiwgYW55b25lIGNhbiB0cmlnZ2VyIHRoaXM6IHRoZSBob2xkZXIKaXMgcGFpZCBmcm9tIHRoZSBib25kIGFuZCBtaW50aW5nIGhhbHRzIChzZWUgYHJlc3VtZWApLgAAAAANY2xhaW1fZGVmYXVsdAAAAAAAAAEAAAAAAAAAA3JpZAAAAAAGAAAAAQAAA+kAAAALAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAFZBZG1pbjogbWFrZSB0aGUgYW5ub3VuY2VkIHdpdGhkcmF3YWwsIG9uY2UuIE5ldmVyIHdoaWxlIGhhbHRlZCwgbmV2ZXIgYmVsb3cgdGhlIGZsb29yLgAAAAAADXdpdGhkcmF3X2JvbmQAAAAAAAACAAAAAAAAAAJ0bwAAAAAAEwAAAAAAAAAGYW1vdW50AAAAAAALAAAAAQAAA+kAAAACAAAH0AAAAAVFcnJvcgAAAA==",
        "AAAAAAAAAAAAAAAQcGF5b3V0X3JlZmVyZW5jZQAAAAEAAAAAAAAAA3JpZAAAAAAGAAAAAQAAABA=",
        "AAAAAAAAAFVXaGF0IGEgZGVwb3NpdG9yIHdyaXRlcyBpbiB0aGUgU1BFSSBjb25jZXB0bywgYW5kIHdoYXQgdGhlIGlzc3VlciB3cml0ZXMgaW4gYSBwYXlvdXQuAAAAAAAAEWRlcG9zaXRfcmVmZXJlbmNlAAAAAAAAAQAAAAAAAAAHYWNjb3VudAAAAAAGAAAAAQAAABA=",
        "AAAAAAAAAI9BZG1pbjogYW5ub3VuY2UgYSB3aXRoZHJhd2FsLiBJdCBjYW4gYmUgbWFkZSBvbmx5IGFmdGVyIHRoZSBub3RpY2UsIHdoaWNoIGlzIGxvbmdlciB0aGFuIGEKcmVkZW1wdGlvbiB0YWtlcywgYW5kIG9ubHkgZHVyaW5nIHRoZSB3ZWVrIGFmdGVyIGl0LgAAAAATYW5ub3VuY2Vfd2l0aGRyYXdhbAAAAAABAAAAAAAAAAZhbW91bnQAAAAAAAsAAAABAAAD6QAAB9AAAAAERXhpdAAAB9AAAAAFRXJyb3IAAAA=" ]),
      options
    )
  }
  public readonly fromJSON = {
    mint: this.txFromJSON<Result<i128>>,
        stats: this.txFromJSON<Stats>,
        config: this.txFromJSON<Config>,
        halted: this.txFromJSON<boolean>,
        redeem: this.txFromJSON<Result<u64>>,
        resume: this.txFromJSON<Result<void>>,
        account: this.txFromJSON<Result<Account>>,
        announced: this.txFromJSON<Option<Exit>>,
        post_bond: this.txFromJSON<null>,
        bond_floor: this.txFromJSON<i128>,
        keep_alive: this.txFromJSON<null>,
        redemption: this.txFromJSON<Result<Redemption>>,
        open_account: this.txFromJSON<u64>,
        prove_payout: this.txFromJSON<Result<void>>,
        claim_default: this.txFromJSON<Result<i128>>,
        withdraw_bond: this.txFromJSON<Result<void>>,
        payout_reference: this.txFromJSON<string>,
        deposit_reference: this.txFromJSON<string>,
        announce_withdrawal: this.txFromJSON<Result<Exit>>
  }
}