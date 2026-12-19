import { BASE_FEE, Contract, Operation, SorobanDataBuilder, TransactionBuilder, xdr } from '@stellar/stellar-sdk';

export const RENT_TARGET_LEDGERS = 500_000;

/** Build an unsigned TTL extension for this contract's instance and WASM code. */
export async function prepareContractRent(server, networkPassphrase, source, contractId) {
  const { executable } = await server.getContractInstance(contractId);
  if (executable.type !== 'contractExecutableWasm') throw new Error(`Expected WASM contract ${contractId}`);
  const keys = [
    new Contract(contractId).getFootprint(),
    xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash: executable.value })),
  ];
  const { entries, latestLedger } = await server.getLedgerEntries(...keys);
  if (entries.length !== keys.length || entries.some((entry) => entry.liveUntilLedgerSeq == null)) {
    throw new Error(`Cannot read the instance and code TTL for ${contractId}`);
  }
  const footprint = entries
    .filter((entry) => entry.liveUntilLedgerSeq - latestLedger < RENT_TARGET_LEDGERS)
    .map((entry) => entry.key);
  if (footprint.length === 0) return null;

  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .setSorobanData(new SorobanDataBuilder().setReadOnly(footprint).build())
    .addOperation(Operation.extendFootprintTtl({ extendTo: RENT_TARGET_LEDGERS }))
    .setTimeout(90)
    .build();
  return server.prepareTransaction(tx);
}
