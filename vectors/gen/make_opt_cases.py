# Synthetic CEP cases for the optimistic SPEI escrow. Fresh RSA key, invented accounts.
import json, sys
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from powref import BYB, MNT, RDM, ESCROW2
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes

CERT = '00000100000100099999'
SELLER_CLABE = '012180000000000111'  # receives the pesos
BUYER_CLABE = '646180000000000222'   # must send them from their own account
OTHER_CLABE = '072180000000000333'

def cep(fecha='14122026', hora='113000', ben=SELLER_CLABE, ord_=BUYER_CLABE,
        concepto='PAGO ' + BYB(1), monto='1500.00', cert=CERT):
    f = [''] * 45
    f[2] = '30'; f[3] = fecha; f[4] = fecha; f[5] = hora; f[6] = '40012'
    f[7] = 'BANCOA'; f[8] = 'ORDENANTE SINTETICO'; f[9] = '40'; f[10] = ord_
    f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'BENEFICIARIO SINTETICO'; f[14] = '40'
    f[15] = ben; f[16] = 'XAXX010101000'; f[17] = concepto; f[18] = '0.00'; f[19] = monto
    for i in range(20, 44):
        f[i] = 'NA'
    f[44] = cert
    return ('|'.join(f) + '||').encode()

bank = rsa.generate_private_key(public_exponent=65537, key_size=2048)
other = rsa.generate_private_key(public_exponent=65537, key_size=2048)
n = bank.public_key().public_numbers().n
cases = {}
def add(name, msg, key=bank):
    cases[name] = {'msg': msg.hex(), 'sig': key.sign(msg, padding.PKCS1v15(), hashes.SHA512()).hex()}

add('valid', cep())
add('other_ben', cep(ben=OTHER_CLABE))
add('third_party', cep(ord_=OTHER_CLABE))
add('forged', cep(), key=other)
add('short_amount', cep(monto='1400.00'))
add('wrong_ref', cep(concepto='PAGO ' + BYB(2)))
add('late', cep(hora='120500'))          # after a 12:00 deadline (+10 min skew)
add('before_take', cep(fecha='13122026'))

json.dump({'cert': CERT, 'n': n.to_bytes(256, 'big').hex(),
           'r2': (((1 << 2048) ** 2) % n).to_bytes(256, 'big').hex(),
           'seller_clabe': SELLER_CLABE, 'buyer_clabe': BUYER_CLABE, 'cases': cases},
          open(sys.argv[1] if len(sys.argv) > 1 else 'opt_cases.json', 'w'), indent=1)
print('ok', len(cases))
