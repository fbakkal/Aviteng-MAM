# Playout MAM — Yol Haritası

Hedef: küçük/orta ölçekli bir yayın kuruluşunun arşivini ve yayına hazırlık akışını
yönetebilen, yayıncılık standartlarına uygun bağımsız bir MAM. Her faz kendi başına
kullanılabilir bir sürümle biter.

---

## Faz 1 — Veritabanı ve yayına hazır içerik (v1.1 – v1.4)

Amaç: verilerin profesyonel bir veritabanında durması, ardından her dosyanın oynatılabilir
önizlemesi ve teknik denetimi.

> **Sıra değişti (Aralık 2026):** PostgreSQL, Faz 3'ten Faz 1'in başına alındı. Kalıcı iş
> kuyruğu, denetim izi ve Material ID zaten veritabanında yaşayacak; bunları önce JSON'la
> yazıp sonra taşımak iki kez iş demek.

| Sürüm | İş | Açıklama |
|---|---|---|
| **v1.1** | **PostgreSQL** | Katalog, metadata, subclip, kullanıcılar, API anahtarları ve oturumlar veritabanında. Bağlantı adresi ayarlanabilir: aynı VM'de ya da ayrı DB VM'inde. Şema sürümlemesi (migration) ve tek seferlik geçiş aracı (JSON → DB). JSON modu küçük kurulumlar için bir sürüm daha korunur. |
| v1.1 | Oturumlar DB'de | Sunucu yeniden başlayınca kullanıcılar çıkış yapmaz. |
| v1.2 | **Kalıcı iş kuyruğu** | Worker işleri (probe, thumbnail, proxy, QC) DB tablosunda; durum, ilerleme, hata, yeniden deneme, öncelik. Arayüzde "İşler" ekranı. |
| v1.2 | **Proxy üretimi** | Her klip için H.264/AAC düşük çözünürlüklü MP4 (ör. 640×360, 1 Mbps, zaman kodu korunur). Önizleme ve subclip işaretleme proxy üzerinden; MXF/ProRes/XDCAM sorunu kalkar. |
| v1.3 | **Teknik QC** | `blackdetect`, `freezedetect`, `silencedetect`, çözünürlük/kare hızı/ses kanal kuralları. Sonuç: Geçti / Uyarı / Kaldı + zaman damgalı bulgular. |
| v1.3 | **Ses yüksekliği (EBU R128)** | `ebur128` ile integrated loudness, true peak, LRA. Hedef −23 LUFS (ayarlanabilir). |
| v1.4 | **Sağlama toplamı + teknik metadata** | Alımda xxHash; aktarım sonrası doğrulama. Codec, çözünürlük, kare hızı, ses parçaları, başlangıç zaman kodu aranabilir alanlar. |

## Faz 2 — Kurumsal iş akışı (v1.5 – v1.7)

| İş | Açıklama |
|---|---|
| **Material ID / House ID** | Yoldan bağımsız kalıcı kimlik; yeniden adlandırma/taşımada metadata kopmaz (sağlama toplamıyla eşleştirme). |
| **Onay akışı** | Durumlar: Alındı → QC → Onay bekliyor → Yayına hazır → Arşiv. Rol bazlı onay. |
| **Toplu metadata** | Çoklu seçimle alan düzenleme, CSV içe/dışa aktarma. |
| **Denetim izi** | Her değişikliğin kim/ne zaman/eski→yeni kaydı; klip detayında geçmiş sekmesi. |
| **Kullanıcı dizini** | AD/LDAP ile giriş, grup → yetki eşleme. |
| **Entegrasyon** | Webhook'lar (alındı, QC bitti, onaylandı), BXF/CSV ile trafik sistemi alışverişi, playout'a "yayına hazır" listesi. |

## Faz 3 — Ölçek ve süreklilik (v2.x)

| İş | Açıklama |
|---|---|
| **Birden fazla worker** | Ayrı makinelerde transcode/QC worker'ları (kuyruk DB üzerinden). |
| **HTTPS ve güvenlik** | Yerleşik TLS veya belgelenmiş ters vekil; oturum politikası, parola kuralları. |
| **İzleme** | Prometheus metrikleri, yapılandırılmış log, sağlık uçlarının genişletilmesi. |
| **Yedekleme** | Zamanlanmış veritabanı ve ayar yedeği, geri yükleme prosedürü. |
| **Yüksek erişilebilirlik** | Aktif/pasif iki MAM sunucusu (veritabanı ayrıldıktan sonra mümkün). |

---

## Öncelik

1. **PostgreSQL** (v1.1) — profesyonel veri katmanı; sonraki her özelliğin temeli.
2. **İş kuyruğu + proxy** (v1.2) — en görünür eksik; MXF/ProRes arşivinde önizleme bugün çalışmıyor.
3. **QC + loudness** (v1.3) — yayına giden içeriğin teknik güvencesi.
4. **Sağlama toplamı + Material ID** — veri bütünlüğü ve yoldan bağımsız kimlik.

## Kapsam dışı (şimdilik)

Kurgu (NLE) entegrasyonu, yüz/nesne tanıma, otomatik transkripsiyon, bulut depolama
katmanları. İhtiyaç doğarsa Faz 3 sonrası değerlendirilir.
