# Synthetic UK Open Banking payment responses, PS256-signed by a fake "bank" key.
# No real bank, account or person. Output: uk_cases.json
import json, base64, copy, datetime as dt
import os, sys; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from powref import BYB, MNT, RDM, ESCROW2
from cryptography.hazmat.primitives.asymmetric import rsa, padding
from cryptography.hazmat.primitives import hashes
T_OPEN = 1_797_267_600
iso = lambda t, fmt='+00:00': dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S') + fmt
SELLER = ('UK.OBIE.SortCodeAccountNumber', '40400411223344')
BUYER = ('UK.OBIE.SortCodeAccountNumber', '20203099887766')
OTHER = ('UK.OBIE.SortCodeAccountNumber', '60161331926819')
bank = rsa.generate_private_key(public_exponent=65537, key_size=2048)
rogue = rsa.generate_private_key(public_exponent=65537, key_size=2048)
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
HDR = b64(json.dumps({"alg": "PS256", "kid": "synthetic-gb-bank-1", "typ": "JOSE", "cty": "application/json",
      "http://openbanking.org.uk/iat": T_OPEN + 1800, "http://openbanking.org.uk/iss": "0015800001041REAAY",
      "http://openbanking.org.uk/tan": "openbanking.org.uk",
      "crit": ["http://openbanking.org.uk/iat", "http://openbanking.org.uk/iss", "http://openbanking.org.uk/tan"]},
      separators=(',', ':')).encode())
def acct(a, name): return {"SchemeName": a[0], "Identification": a[1], "Name": name}
def v3(**kw):
    d = {"Data": {"DomesticPaymentId": "58923-001", "ConsentId": "58923", "Status": "AcceptedSettlementCompleted",
          "CreationDateTime": iso(T_OPEN + 1790), "StatusUpdateDateTime": iso(T_OPEN + 1800),
          "Initiation": {"InstructionIdentification": "ACME412", "EndToEndIdentification": "FRESCO.21302.GFX.20",
             "InstructedAmount": {"Amount": "250.00", "Currency": "GBP"},
             "DebtorAccount": acct(BUYER, "Buyer Synthetic"),
             "CreditorAccount": acct(SELLER, "Seller Synthetic"),
             "RemittanceInformation": {"Reference": BYB(1), "Unstructured": "USDC order"}}},
         "Links": {"Self": "https://api.synthetic-bank.example/open-banking/v3.1/pisp/domestic-payments/58923-001"}, "Meta": {}}
    return d
def v4get():
    d = v3(); D = d["Data"]
    D["Status"] = "ACCC"; D["StatusUpdateDateTime"] = iso(T_OPEN + 1800, '.911Z')
    del D["Initiation"]["DebtorAccount"]
    D["Debtor"] = acct(BUYER, "Buyer Synthetic")
    D["Initiation"]["RemittanceInformation"] = {"Unstructured": ["USDC order"],
        "Structured": [{"CreditorReferenceInformation": {"Reference": BYB(1)}}]}
    return d
cases = {}
def add(name, doc, key=bank, raw=None, pretty=False):
    body = raw if raw is not None else (json.dumps(doc, indent=2) if pretty else json.dumps(doc, separators=(',', ':'))).encode()
    si = (HDR + '.' + b64(body)).encode()
    sig = key.sign(si, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256())
    cases[name] = {"si": si.decode(), "sig": sig.hex()}
def mod(f, base=v3):
    d = base(); f(d["Data"]); return d
add('v3_valid', v3())
add('v4_get_valid', v4get())
add('pretty_valid', v3(), pretty=True)
add('offset_valid', mod(lambda D: D.update(StatusUpdateDateTime=iso(T_OPEN + 1800 + 3600, '+01:00'))))
add('five_decimals_valid', mod(lambda D: D["Initiation"]["InstructedAmount"].update(Amount="250.00000")))
add('pending', mod(lambda D: D.update(Status="AcceptedSettlementInProcess")))
add('v4_acsp', mod(lambda D: D.update(Status="ACSP"), v4get))
add('rejected', mod(lambda D: D.update(Status="Rejected")))
add('eur', mod(lambda D: D["Initiation"]["InstructedAmount"].update(Currency="EUR")))
add('short', mod(lambda D: D["Initiation"]["InstructedAmount"].update(Amount="249.99")))
add('fraction_pence', mod(lambda D: D["Initiation"]["InstructedAmount"].update(Amount="250.001")))
add('other_creditor', mod(lambda D: D["Initiation"].update(CreditorAccount=acct(OTHER, "Seller Synthetic"))))
add('third_party', mod(lambda D: D["Initiation"].update(DebtorAccount=acct(OTHER, "Someone Else"))))
add('no_debtor', mod(lambda D: D["Initiation"].pop("DebtorAccount")))
add('debtor_conflict', mod(lambda D: D.update(Debtor=acct(OTHER, "Someone Else"))))
add('wrong_ref', mod(lambda D: D["Initiation"]["RemittanceInformation"].update(Reference=BYB(17))))
def ref_in_name(D):
    D["Initiation"]["RemittanceInformation"]["Reference"] = "INV 7781"
    D["Initiation"]["CreditorAccount"]["Name"] = BYB(1)
add('ref_only_in_name', mod(ref_in_name))
def charges(D):
    D["Initiation"]["InstructedAmount"]["Amount"] = "1.00"
    D["Charges"] = [{"ChargeBearer": "BorneByDebtor", "Type": "UK.OBIE.CHAPSOut", "Amount": {"Amount": "250.00", "Currency": "GBP"}}]
add('charges_trap', mod(charges))
def inject(D):
    D["Initiation"]["InstructedAmount"]["Amount"] = "1.00"
    D["Initiation"]["DebtorAccount"]["Name"] = '"},"InstructedAmount":{"Amount":"250.00","Currency":"GBP'
add('injection_in_name', mod(inject))
dup = json.dumps(v3(), separators=(',', ':')).replace('"Amount":"250.00"', '"Amount":"250.00","Amount":"1.00"').encode()
add('duplicate_amount', None, raw=dup)
esc = json.dumps(v3(), separators=(',', ':')).replace('"Amount":"250.00"', '"Am\\u006funt":"250.00"').encode()
add('escaped_key', None, raw=esc)
add('late', mod(lambda D: D.update(StatusUpdateDateTime=iso(T_OPEN + 3600 + 3600))))
add('before_take', mod(lambda D: D.update(StatusUpdateDateTime=iso(T_OPEN - 3600))))
add('forged', v3(), key=rogue)
deep = v3(); x = deep["Meta"]
for _ in range(12): x["n"] = {}; x = x["n"]
add('too_deep', deep)
# legacy b64=false form (v3.1.3 and earlier): signing input is header..raw body -> not accepted
body = json.dumps(v3(), separators=(',', ':')).encode()
si = (HDR + '.').encode() + body
cases['legacy_unencoded'] = {"si": si.decode(), "sig": bank.sign(si, padding.PSS(mgf=padding.MGF1(hashes.SHA256()), salt_length=32), hashes.SHA256()).hex()}

# --- targeted cases (mutation survivors) ---
cv = lambda: json.dumps(v3(), separators=(',', ':'))
add('escaped_reference', None, raw=cv().replace('"Reference":"%s"' % BYB(1), '"Reference":"%s\\u0031"' % BYB('')).encode())
add('trailing_garbage', None, raw=(cv() + ' x').encode())
add('bad_literal', None, raw=cv().replace('"Meta":{}', '"Meta":{"flag":tru}').encode())
add('control_char', None, raw=cv().replace('"Unstructured":"USDC order"', '"Unstructured":"USDC\norder"').encode())
def two_refs(D):
    D["Initiation"]["RemittanceInformation"]["Structured"] = [{"CreditorReferenceInformation": {"Reference": "INV-7781"}},
                                                            {"CreditorReferenceInformation": {"Reference": BYB(1)}}]
add('ref_in_second_structured', mod(two_refs, v4get))
r2 = lambda n: pow(2, 4096, n).to_bytes(256, 'big').hex()
nb = bank.public_key().public_numbers().n; nr = rogue.public_key().public_numbers().n
json.dump({"n": nb.to_bytes(256, 'big').hex(), "r2": r2(nb), "rogue_n": nr.to_bytes(256, 'big').hex(), "rogue_r2": r2(nr),
           "seller": ':'.join(SELLER), "buyer": ':'.join(BUYER), "cases": cases}, open('uk_cases.json', 'w'), indent=1)
print(len(cases), 'cases; max signing input', max(len(c['si']) for c in cases.values()))
