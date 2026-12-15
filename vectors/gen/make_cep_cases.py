# Synthetic CEP cases for the escrow tests. Fresh RSA key, invented names and
# accounts: no real personal data. Field layout matches real Banxico CEPs
# (index -> meaning, verified against cep-python cassettes):
#   3 fecha operacion DDMMYYYY, 5 hora HHMMSS, 10 CLABE ordenante,
#   15 CLABE beneficiario, 17 concepto, 19 monto, 44 numeroCertificado.
import json, sys
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes

CERT = '00000100000100099999'
SELLER_CLABE = '646180000000000001'
OTHER_CLABE = '646180000000000777'
VICTIM_CLABE = '072180000000000555'
BUYER_CLABE = '012180000000000002'

def cep(fecha='14122026', hora='113000', ben=SELLER_CLABE, ord_=BUYER_CLABE, concepto='PAGO BYB1 USDC',
        monto='1500.00', cert=CERT):
    f = [''] * 45
    f[2] = '30'; f[3] = fecha; f[4] = fecha; f[5] = hora; f[6] = '40012'
    f[7] = 'BANCOA'; f[8] = 'COMPRADOR SINTETICO'; f[9] = '40'; f[10] = ord_
    f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'VENDEDOR SINTETICO'; f[14] = '40'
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
rogue, _, _ = keypair()
sign = lambda key, m: key.sign(m, padding.PKCS1v15(), hashes.SHA512()).hex()

cases = {}
def add(name, msg, key=bank):
    cases[name] = {'msg': msg.hex(), 'sig': sign(key, msg)}

add('valid', cep())
add('valid_second', cep(hora='113500'))                    # a different genuine payment
add('wrong_amount', cep(monto='150.00'))                   # genuine but smaller payment
add('wrong_beneficiary', cep(ben=OTHER_CLABE))             # paid someone else
add('no_reference', cep(concepto='RENTA DICIEMBRE'))       # unrelated payment between same parties
add('old_payment', cep(fecha='10122026'))                  # made before the escrow opened
add('unknown_cert', cep(cert='00000100000100011111'))      # bank key not in registry
add('forged', cep(), key=rogue)                            # signed by a key that is not the bank's
add('third_party_payer', cep(ord_=VICTIM_CLABE))         # triangulation: a victim paid
add('ref_prefix_trap', cep(concepto='PAGO BYB10 USDC'))    # reference of escrow 10, not 1
json.dump({'cert': CERT, 'n': n, 'r2': r2, 'seller_clabe': SELLER_CLABE, 'buyer_clabe': BUYER_CLABE, 'cases': cases},
          open(sys.argv[1] if len(sys.argv) > 1 else 'cep_cases.json', 'w'), indent=1)
print('ok', len(cases), 'cases')
