# Synthetic CEP cases for the proof-mint stablecoin tests. Fresh RSA keys, invented
# names and accounts: no real personal data. Same field layout as make_cep_cases.py.
import json, sys
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from powref import BYB, MNT, RDM, ESCROW2
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes

CERT = '00000100000100099999'
ROGUE_CERT = '00000100000100066666'
RESERVE_CLABE = '012180000000000100'   # issuer's reserve at the synthetic receiving bank
USER_CLABE = '012180000000000002'      # depositor's own KYC'd account
OTHER_CLABE = '646180000000000777'
VICTIM_CLABE = '072180000000000555'

def cep(fecha='14122026', hora='113000', ben=RESERVE_CLABE, ord_=USER_CLABE,
        concepto='DEPOSITO ' + MNT(1), monto='1500.00', cert=CERT):
    f = [''] * 45
    f[2] = '30'; f[3] = fecha; f[4] = fecha; f[5] = hora; f[6] = '40012'
    f[7] = 'BANCOA'; f[8] = 'ORDENANTE SINTETICO'; f[9] = '40'; f[10] = ord_
    f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'BENEFICIARIO SINTETICO'; f[14] = '40'
    f[15] = ben; f[16] = 'XAXX010101000'; f[17] = concepto; f[18] = '0.00'; f[19] = monto
    for i in range(20, 44):
        f[i] = 'NA'
    f[44] = cert
    return ('|'.join(f) + '||').encode()

def keypair():
    k = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    n = k.public_key().public_numbers().n
    return k, n.to_bytes(256, 'big').hex(), (((1 << 2048) ** 2) % n).to_bytes(256, 'big').hex()

bank, n, r2 = keypair()
rogue, rn, rr2 = keypair()
sign = lambda key, m: key.sign(m, padding.PKCS1v15(), hashes.SHA512()).hex()

cases = {}
def add(name, msg, key=bank):
    cases[name] = {'msg': msg.hex(), 'sig': sign(key, msg)}

# Deposits into the reserve (mint side)
add('dep_valid', cep())
add('dep_valid_second', cep(hora='113500', concepto='DEPOSITO ' + MNT(1) + ' B'))
add('dep_other_ben', cep(ben=OTHER_CLABE))                 # paid somewhere else, not the reserve
add('dep_third_party', cep(ord_=VICTIM_CLABE))             # triangulation: a victim paid
add('dep_forged', cep(), key=rogue)                        # not signed by the bank
add('dep_prefix_trap', cep(concepto='DEPOSITO ' + MNT(10)))     # account 10's reference
add('dep_old', cep(fecha='10122026'))                      # before the account was registered
add('dep_centavos', cep(hora='113700', monto='1500.05'))
add('dep_bad_amount', cep(hora='113800', monto='1,500.00'))
add('dep_one_decimal', cep(hora='113900', monto='1500.5'))
add('dep_no_dot', cep(hora='114000', monto='150000'))        # no decimal point at all
add('dep_rogue_cert', cep(cert=ROGUE_CERT), key=rogue)     # stolen admin registers its own "bank" key
add('dep_outflow_as_deposit', cep(ben=USER_CLABE, ord_=RESERVE_CLABE, concepto='DEPOSITO ' + MNT(1)))
# Payouts from the reserve (redemption side); redemption opened 12:00, paid 12:30
add('rdm_valid', cep(hora='123000', ben=USER_CLABE, ord_=RESERVE_CLABE, concepto='RETIRO ' + RDM(1), monto='1000.00'))
add('rdm_wrong_amount', cep(hora='123000', ben=USER_CLABE, ord_=RESERVE_CLABE, concepto='RETIRO ' + RDM(1), monto='900.00'))
add('rdm_wrong_payee', cep(hora='123000', ben=OTHER_CLABE, ord_=RESERVE_CLABE, concepto='RETIRO ' + RDM(1), monto='1000.00'))
add('rdm_no_ref', cep(hora='123000', ben=USER_CLABE, ord_=RESERVE_CLABE, concepto='DEVOLUCION', monto='1000.00'))  # unrelated reserve->user payment
add('rdm_deposit_as_payout', cep(hora='123000', concepto='RETIRO ' + RDM(1), monto='1000.00'))

json.dump({'cert': CERT, 'n': n, 'r2': r2, 'rogue_cert': ROGUE_CERT, 'rogue_n': rn, 'rogue_r2': rr2,
           'reserve_clabe': RESERVE_CLABE, 'user_clabe': USER_CLABE, 'cases': cases},
          open(sys.argv[1] if len(sys.argv) > 1 else 'mint_cases.json', 'w'), indent=1)
print('ok', len(cases), 'cases')
