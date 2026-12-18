# Synthetic CEP cases for the Trustless Work adapter. Fresh RSA key, invented accounts.
import json, os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from powref import BYB, contract_address
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes

ESCROW = contract_address('pow test trustless work')
REF = BYB(0, ESCROW)
CERT = '00000100000100099999'
SELLER_CLABE = '012180000000000111'  # receives the pesos
BUYER_CLABE = '646180000000000222'   # must send them from their own account
OTHER_CLABE = '072180000000000333'

def cep(fecha='14122026', hora='113000', ben=SELLER_CLABE, ord_=BUYER_CLABE,
        concepto='PAGO ' + REF, monto='1500.00', cert=CERT):
    f = [''] * 45
    f[2] = '30'; f[3] = fecha; f[4] = fecha; f[5] = hora; f[6] = '40012'
    f[7] = 'BANCOA'; f[8] = 'ORDENANTE SINTETICO'; f[9] = '40'; f[10] = ord_
    f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'BENEFICIARIO SINTETICO'; f[14] = '40'
    f[15] = ben; f[16] = 'XAXX010101000'; f[17] = concepto; f[18] = '0.00'; f[19] = monto
    for i in range(20, 44):
        f[i] = 'NA'
    f[44] = cert
    return ('|'.join(f) + '||').encode()

bank, other = (rsa.generate_private_key(public_exponent=65537, key_size=2048) for _ in range(2))
n = bank.public_key().public_numbers().n
cases = {}
def add(name, key=bank, hash_=hashes.SHA512(), **f):
    msg = cep(**f)
    cases[name] = {'msg': msg.hex(), 'sig': key.sign(msg, padding.PKCS1v15(), hash_).hex()}

add('valid')
add('forged', key=other)
add('rs256', hash_=hashes.SHA256())   # the bank's key, under another scheme
add('future', hora='115000')
add('other_ben', ben=OTHER_CLABE)
add('third_party', ord_=OTHER_CLABE)
add('short_amount', monto='1400.00')
add('wrong_ref', concepto='PAGO ' + BYB(0, contract_address('pow test trustless work 2')))
add('two_refs', concepto=f'PAGO {REF} {BYB(1)}')
add('late', hora='121100')
add('before', fecha='13122026')
add('extra_field', concepto=f'PAGO {REF}|')

json.dump({'cert': CERT, 'escrow': ESCROW, 'n': n.to_bytes(256, 'big').hex(),
           'r2': (((1 << 2048) ** 2) % n).to_bytes(256, 'big').hex(),
           'seller_clabe': SELLER_CLABE, 'buyer_clabe': BUYER_CLABE, 'cases': cases},
          open('tw_cases.json', 'w'), indent=1)
print('ok', len(cases))
