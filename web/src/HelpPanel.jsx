import React, { useState } from 'react';
import { X, BookOpen, HardDrive, Image as ImageIcon, Scissors, Settings2, KeyRound, FileText } from 'lucide-react';

const SECTIONS = [
  {
    id: 'genel', icon: BookOpen, title: 'Genel Bakış',
    body: [
      ['p', 'Playout MAM, medya arşivinizi kataloglayan ve yayına hazırlayan bağımsız bir servistir. Tarayıcıdan, ağdaki herhangi bir bilgisayardan kullanılır.'],
      ['h', 'İki depo'],
      ['li', 'Ana Depo: tüm ham içeriğin bulunduğu arşiv. Alt klasörler kategori olarak okunur. MAM ana depoya yazmaz, oradan dosya silmez.'],
      ['li', 'Local Depo: yayına hazırlanan kopyalar. "Local Depoya Aktar" ile ana depodan güvenli şekilde kopyalanır.'],
      ['h', 'Arka plan işçisi (worker)'],
      ['li', 'Süre ölçümü, thumbnail üretimi ve klasör izleme ayrı bir süreçte çalışır. Binlerce dosyalık arşivde bile arayüz donmaz; işçi çökerse otomatik yeniden başlar.']
    ]
  },
  {
    id: 'katalog', icon: HardDrive, title: 'Katalog ve Aktarım',
    body: [
      ['li', 'Ana Depo / Local Depo sekmeleri arasında geçiş yapın; arama kutusu isim, kategori, etiket ve tüm metadata alanlarında arar.'],
      ['li', 'Ana depoda klipleri seçip "Local Depoya Aktar" deyin. Kopyalama önce geçici (.part) dosyaya yapılır, bitince gerçek ada çevrilir — yarıda kesilen kopya hiçbir zaman "hazır" görünmez. Aynı anda en fazla 2 kopya çalışır.'],
      ['li', 'Ana Depoyu Tara / Local Depoyu Tara: diski yeniden okur. Watch folder açıksa yeni dosyalar zaten otomatik görünür.'],
      ['li', 'MAM Yeniden Başlat: katalogu ve işçiyi sıfırdan kurar; sunucu kapanmaz, oturumlar düşmez.']
    ]
  },
  {
    id: 'meta', icon: ImageIcon, title: 'Metadata',
    body: [
      ['p', 'Bir klibe tıklayıp Meta sekmesini açın. EBU Core esinli alanlar: başlık, tür (genre), editöryel format, atmosfer, tempo, dizi/bölüm, etiket, açıklama, puan.'],
      ['li', 'Yayın hakları: hak sahibi, geçerlilik başlangıç/bitiş tarihi, oynatma limiti.'],
      ['li', 'Metadata dosya yoluna bağlıdır: ana depodaki klip ile local kopyası aynı metadata\'yı paylaşır.']
    ]
  },
  {
    id: 'subclip', icon: Scissors, title: 'Subclip',
    body: [
      ['li', 'Local depodaki bir klipte giriş/çıkış noktası işaretleyip sanal alt klip oluşturun. Fiziksel kopya üretilmez; diskte yer kaplamaz.'],
      ['li', 'Subclip\'in thumbnail\'i kendi giriş karesinden üretilir.']
    ]
  },
  {
    id: 'ayarlar', icon: Settings2, title: 'Ayarlar ve Yetkiler',
    body: [
      ['li', 'Depolar: ana/local/cache yolları ve canlı erişim durumu (erişilebilir / yazılabilir).'],
      ['li', 'MAM: watch folder, periyodik tarama (ağ paylaşımlarında önerilir), thumbnail ayarları.'],
      ['li', 'ffmpeg: araç yolları ve çalışıp çalışmadığı.'],
      ['h', 'Yetkiler'],
      ['li', 'MAM: katalog, metadata, aktarım, subclip.'],
      ['li', 'Silme: local depodan fiziksel dosya silme.'],
      ['li', 'Ayarlar: ayarlar, kullanıcılar, API anahtarları. Admin rolü her şeye sahiptir.'],
      ['li', 'Güvenlik: 5 hatalı girişte o adres 1 dakika kilitlenir. Varsayılan admin parolasını ilk girişte değiştirin.']
    ]
  },
  {
    id: 'api', icon: KeyRound, title: 'Entegrasyon (API)',
    body: [
      ['p', 'Playout sunucusu veya başka sistemler MAM\'ı ağdan REST API ile sorgulayabilir. Ayarlar > API Anahtarları\'ndan anahtar üretin ve isteklerde X-API-Key başlığıyla gönderin.'],
      ['li', 'GET /api/v1/assets — liste ve arama (source, q, genre, category).'],
      ['li', 'GET /api/v1/assets/{id} — tek asset + metadata.'],
      ['li', 'POST /api/v1/assets/{id}/transfer — local depoya aktar.'],
      ['li', 'PUT /api/v1/assets/{id}/meta — metadata güncelle.'],
      ['li', 'Ayrıntılar kurulum klasöründeki API.md dosyasında.']
    ]
  },
  {
    id: 'log', icon: FileText, title: 'Loglar',
    body: [
      ['li', 'Her işlem, yapan kullanıcının adıyla kaydedilir (API istekleri "api:<anahtar adı>" olarak görünür).'],
      ['li', 'Loglar ayrıca günlük dosyalar olarak logs klasörüne yazılır.']
    ]
  }
];

export default function HelpPanel({ onClose }) {
  const [active, setActive] = useState('genel');
  const sec = SECTIONS.find((s) => s.id === active) || SECTIONS[0];
  const Icon = sec.icon;
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="help-shell" onClick={(e) => e.stopPropagation()}>
        <div className="help-head">
          <div className="help-title"><BookOpen size={16} /> MAM Kullanım Kılavuzu</div>
          <button className="modal-x" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="help-body">
          <nav className="help-nav">
            {SECTIONS.map((s) => {
              const SIcon = s.icon;
              return (
                <button key={s.id} className={`help-nav-item ${s.id === active ? 'active' : ''}`} onClick={() => setActive(s.id)}>
                  <SIcon size={13} /> {s.title}
                </button>
              );
            })}
          </nav>
          <div className="help-main">
            <div className="help-main-head"><Icon size={18} /> {sec.title}</div>
            <div className="help-content">
              {sec.body.map(([t, text], i) => (
                t === 'h' ? <h4 key={i} className="help-h">{text}</h4>
                  : t === 'li' ? <div key={i} className="help-li"><span className="help-bullet">•</span><span>{text}</span></div>
                    : <p key={i} className="help-p">{text}</p>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
