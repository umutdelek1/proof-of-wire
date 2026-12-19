# proof-of-wire düzeltme planı

Plan onaylandı: 2026-12-19. Kullanıcı "SEN YAP" diyerek liderin önerdiği varsayılanları seçti: hedef hackathon, önce 1. dilim, sonra 2. dilim, her dilim ayrı dal ve PR.

**Karar satırı**
- **Seçim:** iki dilimli düzeltme. Her dilim ayrı dalda (`fix/dilim-1`, `fix/dilim-2`) ve ayrı PR'da. CI yeşil ve çapraz inceleme temiz olmadan PR hazır sayılmaz. `main`'e birleştirme kullanıcının açık onayıyla yapılır, çünkü hackathon canlı sitesini değiştirir.
- **Elenen en güçlü alternatif:** token izin listesi (escrow `open` ve mint teminatı yalnızca listedeki tokenı kabul eder). Elendi, çünkü:
  - kontrat ABI'sini, deploy betiğini ve web'i birlikte değiştirir;
  - ihraççının clawback yapmasını yine engellemez.
  Bunun yerine **çekme modeli** seçildi: başarısız ödeme borç olarak yazılır, alıcı sonra `withdraw` ile çeker. Bu "para takılıyor" sorununu çözer. Clawback ihraççıya duyulan güven varsayımı olarak belgelenir ve web uyarır.
- **Belirleyici kanıt:** E1–E9 uç durum testleri (aşağıda) para takılmasını ve yanlış hata kodlarını gerçek `cargo test` ile gösterdi.
- **Kararı değiştirecek koşul:** hedef mainnet olursa izin listesi, UK `SecondaryIdentification`, guardian çoklu imzası ve profesyonel denetim 1. dilime taşınır.

**En riskli varsayım ve sınaması**
- **Varsayım:** kontrat içinden `TokenClient::try_transfer` ile SAC'ın "yetkisiz alıcı" (11) ve "bakiye yetersiz" (10) hatası yakalanabilir; işlem tümden geri dönmez.
- **Dayanak:**
  - Soroban host'ta `try_call`, kontrat hatalarını kurtarılabilir sayar (`soroban-env-host` `host.rs` try_call yolu).
  - Escrow bugün engine çağrısında aynı mekanizmayı kullanıyor (`try_invoke_contract`).
  - E6 testinde SAC hatası `Err(Err(InvokeError::Contract(11)))` olarak geri geldi, abort olmadı.
- **İlk görevin ilk adımı** bunu tek bir testle sınamaktır. Tutmazsa B planı: `take`, `claim` ve `prove` anında alıcının `authorized` durumu kontrol edilir, yetkisizse işlem açık hatayla reddedilir.

## Kaynaklar
- **İnceleme:** 4 bağımsız inceleme (R1 Escrow ve R3 Mint+adaptör Codex ile; R2 Engine+RSA ve R4 Web/CI/belgeler Gemini ile), lider doğrulaması, uç durum testleri. Taban commit: `3793f46`.
- **Uç durum testleri** (karakterizasyon, bugünkü davranışı belgeler), repo dışında `C:\Users\umutd\.t3\scratch\2026-12-18-githubima-ulas-orda-ki-proof-cc637015\pow-poc`:
  - `contracts/escrow/src/edge.rs`: E1–E4
  - `contracts/mint/src/edge.rs`: E4, E7, E8
  - `adapters/trustless-work/src/edge.rs`: E5, E6
  - `contracts/engine/src/edge.rs`: E9
- **Yerel ortam:** Rust GNU host kurulu (`~/.cargo/bin`); `cargo test --release` 150/150 geçiyor; web `npm test` Windows'ta 11/12 (düşen test İ-6'nın konusu).

## Aşama 1: `fix/dilim-1` (para takılması, jürinin gördükleri, CI)

- [ ] **İ-1 Escrow ödeme takılması (çekme modeli)**
  - **Tanım:** `contracts/escrow` içinde alıcıya veya satıcıya yapılan her ödeme `try_transfer` ile denenir. Başarısız olursa tutar `Owed(adres, token)` olarak birikir. Yeni `withdraw(adres, token)` fonksiyonu yalnızca adresin kendi yetkisiyle bu tutarı gönderir. Durum geçişleri (Released/Refunded) ödeme başarısız olsa da tamamlanır.
  - **Kabul:**
    - E1 tersine çevrilir. Yetkisi kaldırılmış alıcıyla itirazlı siparişte `prove` başarılı olur, durum `Released` olur, borç kaydedilir. Yetki geri verilince `withdraw` tutarı alıcıya öder.
    - E1'in itirazsız durumu artık takılmaz.
    - Mevcut 65 escrow testi ve fuzz "para yaratılmaz/kaybolmaz" testi borçlar dahil geçer.
    - Borcu yalnızca sahibi çekebilir; iki kez çekilemez.
- [ ] **İ-2 Hata kodu çakışması**
  - **Tanım:** escrow ve mint `Error` numaraları SAC hata aralığıyla (1–13) çakışmayacak şekilde 100'den başlar. Adaptör zaten 101'den başlıyor. Web'deki hata eşlemesi ve kontrol listesi (R4: "hata kodu 2 belirsizliği") yeni numaralara göre güncellenir.
  - **Kabul:**
    - Token hatası, kontratın kendi hatasından ayırt edilebilir (E2 gibi bir testte yetersiz bakiye artık `PaymentBeforeTake` olarak görünmez).
    - Web hata metinleri doğru eşleşir.
- [ ] **İ-3 Adaptörde `ready()` doğruluğu**
  - **Tanım:** `adapters/trustless-work` `ready()` fonksiyonu `fee_to` hesabının ödeme alabildiğini (yetki ve trustline) kontrol eder. Ödeyen (`payer_commit`) tutarlılığı, payee ile aynı biçimde kontrol edilebiliyorsa kontrol edilir. Edilemiyorsa nedeni kodda ve README'de yazılır.
  - **Kabul:**
    - E6 tersine çevrilir: `fee_to` yetkisizken `ready()` açık hata döner.
    - E5 ya düzeltilmiş ya da belgelenmiş olur.
    - 16 adaptör testi geçer.
- [ ] **İ-4 Web düzeltmeleri**
  - **Tanım:** `web/` içinde:
    - (a) `orders.ts:33` "proven" bilgisini `used(claim_hash)`'ten çıkarmaz. Kontratın bankayla kanıtlandığını gösteren gerçek kaydını kullanır; yoksa kontrata alan ekler veya olaya dayanır. E3 senaryosunda B siparişi "bankayla doğrulandı" görünmez.
    - (b) Yeniden denemede işlem iki kez gönderilmez: önce önceki tx hash'inin durumu sorgulanır.
    - (c) `views/look.ts` URL'deki `__proto__` ve benzeri anahtarlarla çökmez (`Map` veya `Object.create(null)`).
    - (d) Token bilinen test USDC'si değilse kullanıcıya ihraççı güveni uyarısı gösterilir.
  - **Kabul:** her biri için birim testi var; `npm test` geçer; `npm run build` geçer; ilgili ekranın ekran görüntüsü var.
- [ ] **İ-5 CI ve deploy güvenilirliği**
  - **Tanım:**
    - `testnet.yml` doğrulayıcıyı `verifier/build.sh` ile derler.
    - `ci.yml`, yeniden derlenen `cepverify256.wasm` ile repodaki dosyanın aynı olduğunu kontrol eder (`git diff --exit-code`).
    - CI'a web işi eklenir (`npm ci`, `npm test`, `npm run build`).
    - Adaptör WASM olarak derlenir.
    - Pages yayını yeşil testlere bağlanır.
  - **Kabul:** PR'da tüm CI işleri yeşil. Kasıtlı olarak bozulmuş bir WASM ile drift kontrolü kırmızıya dönüyor (bunun kanıtı PR açıklamasında).
- [ ] **İ-6 `deploy/bank.mjs` Windows yolu ve sessiz anahtar üretimi**
  - **Tanım:** `new URL(...).pathname` yerine `fileURLToPath` kullanılır. PEM yoksa betik açık bir hatayla durur; yeni anahtar yalnızca açık bir bayrakla (`--generate`) üretilir. `examples/shared-registry/testnet.mjs` içindeki aynı yol hatası ve `/tmp` kullanımı da düzeltilir.
  - **Kabul:** Windows'ta `npm test` 12/12 geçer; PEM yokken betik sıfır olmayan bir çıkış koduyla durur.
- [ ] **İ-7 Belge doğruluğu**
  - **Tanım:**
    - README'deki Wycheproof sayısı 621 olur.
    - "70×" ve "26×" oranları ölçülen değerle uyumlu hâle gelir.
    - `SECURITY.md`'deki 47-bit etiketin tek sözleşmeye karşı preimage maliyeti eklenir (~2^47; kiralık GPU ile birkaç saat, birkaç–on USD).
    - `keep_alive` iddiası, anahtar kayıtlarını kapsamadığı biçimde düzeltilir (2. dilimde kod düzeltilirse tekrar güncellenir).
    - Token ihraççısının clawback/freeze yapabilmesi güven varsayımı olarak yazılır.
    - `check_docs` kör noktaları giderilir.
  - **Kabul:** `check_docs` (veya eşdeğeri) CI'da geçer; değişen her sayı kaynağıyla (komut çıktısı) PR açıklamasında yer alır.
- [ ] **İ-8 Regresyon testleri**
  - **Tanım:** `pow-poc` içindeki `edge.rs` testleri repoya taşınır. Düzeltilen davranışlar tersine çevrilmiş beklentiyle (artık takılmıyor), düzeltilmeyenler (E4 31 Şubat, E7 clawback, E8) bilinen sınır olarak isimlendirilir. E4 için tarih doğrulaması eklenirse (31 Şubat reddedilir; escrow, mint ve adaptörde) test reddi bekler.
  - **Kabul:** `cargo test --release` tamamı geçer; test adları davranışı açıkça söyler.

## Aşama 2: `fix/dilim-2` (motorun sağlamlaştırılması)

Not: Motor yükseltilemez. Testnet'te yeniden kurulum gerekir, web'deki kontrat kimlikleri değişir. Kurulum, kullanıcı 1. dilimi birleştirdikten sonra `testnet.yml` ile yapılır.

- [ ] **İ-9 Engine anahtar doğrulaması**
  - **Tanım:**
    - `propose_key` RSA için `r2 == R^2 mod n` eşitliğini doğrular (tek `mont_mul` kontrolü ya da Rust içinde hesaplama).
    - `low_s` içinde `r == 0 || r >= n` durumu `BadSignature` döner.
    - `__constructor` içinde `key_delay` için üst sınır (ör. 30 gün) ya da `checked_add` olur.
    - EC açık anahtarı eğri üzerinde değilse reddedilir; maliyet çok yüksekse bu belgelenir.
  - **Kabul:**
    - E9 tersine çevrilir: yanlış `r2` önerisi `InvalidParams` ile reddedilir.
    - Yeni k-testleri yazılır.
    - 19 engine testi geçer.
    - Eğri dışı `r` hâlâ trap oluyorsa bu README'de belgelenir.
- [ ] **İ-10 Anahtar kayıtlarının saklama süresi**
  - **Tanım:** `keep_key_alive(key_id)` (veya `keep_alive` anahtar listesi alır) eklenir; `consume` başarılı doğrulamadan sonra anahtar kaydının süresini uzatır.
  - **Kabul:** R2 Bulgu 5'teki testin tersi geçer: anahtarın TTL'i uzar.
- [ ] **İ-11 Örnek sözleşme ve referans**
  - **Tanım:**
    - `examples/bank-approval` `proof.scheme == RS512` kontrolü yapar; alan kontrolleri `consume`'dan önce gelir.
    - "Her belge bir kez" yorumu, `consume`'un ödemeyi değil baytları kilitlediğini açıkça söyler (README ve `web/src/views/build.ts` dahil).
    - `contracts/reference` özel önekleri tanımadığı için ya API daraltılır ya da bu sınır belgelenir.
  - **Kabul:** örneğe yanlış şema testi eklenir; referans testi geçer; site metni güncellenir.
- [ ] **İ-12 Doğrudan doğrulayıcı çağrısı**
  - **Tanım:** `verifier/cepverify256.c` içinde 2048-bit ve tek sayı kontrolü `rsa_em` başına alınır (üç şemayı da kapsar), WASM yeniden derlenir.
  - **Kabul:**
    - Harness'ta 2047-bit anahtar `verify`/`verify256` için reddedilir.
    - Tüm Wycheproof vektörleri geçer.
    - İ-5'teki drift kontrolü yeşildir.

## Mainnet'e kalan işler (bu planda yok)
- token izin listesi
- UK `SecondaryIdentification` bağlama
- UK JSON escape/anahtar belirsizliği
- 4096 bayt sınırı
- guardian çoklu imzası ve iki adımlı `set_roles`
- admin'in canlı anahtarı gecikmesiz iptal etmesi
- 47-bit etiket uzunluğu
- profesyonel denetim

## Devir notu (insan okuyucu için)
- İş kuralları: ekip-yonet. Kod yazan model ile inceleyen model farklı sağlayıcılardan olur.
- Lider Claude'un kotası sarı. Uzun turlardan önce önleyici devir nöbetçisi kurulur.
