# Signed receipts for the attack tests (contracts/*/src/attacks.rs). Fresh fake keys, invented accounts.
# The banks here sign exactly what the attacker got them to sign.
import json, base64, datetime as dt
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from powref import BYB, MNT, RDM, ESCROW2
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes

SELLER, BUYER, VICTIM = '012180000000000111', '646180000000000222', '072180000000000333'
RESERVE, USER = '646180000000000100', '012180000000000002'

def cep(concepto, monto='1500.00', ben=SELLER, ord_=BUYER, op='14122026', cal=None, hora='113000'):
    f = [''] * 45
    f[2] = '30'; f[3] = op; f[4] = cal or op; f[5] = hora; f[6] = '40012'
    f[7] = 'BANCOA'; f[8] = 'ORDENANTE SINTETICO'; f[9] = '40'; f[10] = ord_
    f[11] = 'XAXX010101000'; f[12] = 'BANCOB'; f[13] = 'BENEFICIARIO SINTETICO'; f[14] = '40'
    f[15] = ben; f[16] = 'XAXX010101000'; f[17] = concepto; f[18] = '0.00'; f[19] = monto
    for i in range(20, 44): f[i] = 'NA'
    f[44] = '00000100000100099999'
    return ('|'.join(f) + '||').encode()

def key():
    k = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    n = k.public_key().public_numbers().n
    return k, n.to_bytes(256, 'big').hex(), (((1 << 2048) ** 2) % n).to_bytes(256, 'big').hex()
mx, mn, mr = key()
uk, un, ur = key()
cases = {}
def add(name, msg):
    cases[name] = {'msg': msg.hex(), 'sig': mx.sign(msg, padding.PKCS1v15(), hashes.SHA512()).hex()}

add('plain', cep('PAGO ' + BYB(1)))
add('two_refs', cep(BYB(1) + ' ' + BYB(2)))
add('second', cep('PAGO ' + BYB(2), hora='113100'))
add('other_instance', cep('PAGO ' + BYB(1, ESCROW2)))
add('lookalike', cep(BYB(1) + ' ' + BYB(2) + 'X'))
add('victim_pays', cep('PAGO ' + BYB(1), ord_=VICTIM))
add('pipe_in_concepto', cep(BYB(1) + '|0.00|1500.00', monto='1.00'))        # really moved 1.00 peso
# Friday 11 Dec 2026 19:00: after the SPEI cut-off, so "fecha de operacion" is Monday the 14th.
add('friday_evening', cep('PAGO ' + BYB(1), op='14122026', cal='11122026', hora='190000'))
add('byb_and_mnt', cep(BYB(1) + ' ' + MNT(1), ben=RESERVE, ord_=USER))
add('byb_alone', cep(BYB(1), ben=RESERVE, ord_=USER))
add('dep_second', cep('DEPOSITO ' + MNT(1), ben=RESERVE, ord_=USER, hora='113100'))
add('dep', cep('DEPOSITO ' + MNT(1), ben=RESERVE, ord_=USER))
add('dep_evening', cep('DEPOSITO ' + MNT(1), ben=RESERVE, ord_=USER, op='15122026', cal='14122026', hora='190000'))
add('dep_pipe', cep(MNT(1) + '|0.00|1500.00', ben=RESERVE, ord_=USER, monto='1.00'))
# the same transfer, its receipt signed again after a certificate change: only field 44 differs
add('dep_reissued', cep('DEPOSITO ' + MNT(1), ben=RESERVE, ord_=USER).replace(b'00000100000100099999', b'00000100000100088888'))
add('dep_over_cap', cep('DEPOSITO ' + MNT(1), ben=RESERVE, ord_=USER, monto='5000.00'))
add('payout', cep('RETIRO ' + RDM(1), ben=USER, ord_=RESERVE, monto='1000.00', hora='123000'))

T = 1_797_267_600
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
iso = lambda t: dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
def ob(name, iat, ref, status='ACCC', **more):
    a = lambda i: {'SchemeName': 'UK.OBIE.SortCodeAccountNumber', 'Identification': i, 'Name': 'Synthetic'}
    hdr = {'alg': 'PS256', 'kid': 'k', 'http://openbanking.org.uk/iat': iat, 'crit': ['http://openbanking.org.uk/iat']}
    body = {'Data': {'DomesticPaymentId': '58923-001', 'Status': status, 'StatusUpdateDateTime': iso(T + 1800),
        'Debtor': a('20203099887766'),
        'Initiation': {'InstructedAmount': {'Amount': '250.00', 'Currency': 'GBP'},
                       'CreditorAccount': a('40400411223344'), 'RemittanceInformation': {'Reference': ref, **more}}}}
    j = lambda d: b64(json.dumps(d, separators=(',', ':')).encode())
    si = (j(hdr) + '.' + j(body)).encode()
    cases[name] = {'msg': si.hex(), 'sig': uk.sign(si, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256()).hex()}
# The SAME payment, fetched twice from the bank (GET /domestic-payments/58923-001): only `iat` differs.
ob('uk_get_1', T + 1810, BYB(1) + ' ' + BYB(2))
ob('uk_get_2', T + 1840, BYB(1) + ' ' + BYB(2))
ob('uk_one_1', T + 1810, BYB(1))
ob('uk_one_2', T + 1840, BYB(1))
ob('uk_free_text', T + 1810, BYB(1), Unstructured='also for ' + BYB(2))
ob('uk_free_text_ok', T + 1810, BYB(1), Unstructured=['USDC ' + BYB(1), 'thanks'])
ob('uk_acsc', T + 1810, BYB(1), 'ACSC')
json.dump({'mx_n': mn, 'mx_r2': mr, 'uk_n': un, 'uk_r2': ur, 'cases': cases}, open('attack_cases.json', 'w'), indent=1)
print('ok', len(cases))
