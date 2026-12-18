// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 ustauretim
//
// Rehber sayfalarının kaynak metni (TR + EN). docs/tools/gen-site-en.mjs bunu
// HTML'e çevirir. Kural: yalnızca resmi metinde doğrulanmış ya da deponun kendi
// eşleme dosyalarında yazan şeyler; fiyat, istatistik ve hukuki güvence yok.
//
// Doğrulama (2026-12-15, EUR-Lex metni okundu):
//  - DORA m.64: 17 Ocak 2025'ten uygulanır, doğrudan uygulanabilir.
//  - DORA m.19(1), 19(4), 19(5); m.26(1); m.28(3); m.29 başlığı; m.30(1)-(3).
//  - (AB) 2025/301 m.5: 4 saat / 24 saat / 72 saat / bir ay süreleri.
//  - (AB) 2024/2956: bilgi kaydı standart şablonları (uygulama teknik standardı).

export const UPDATED = '2026-12-18';

export const SOURCES = {
  dora: { label: 'Regulation (EU) 2022/2554 (DORA)', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32022R2554' },
  rts301: { label: 'Commission Delegated Regulation (EU) 2025/301', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32025R0301' },
  its2956: { label: 'Commission Implementing Regulation (EU) 2024/2956', url: 'https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32024R2956' },
};

export const PAGES = [
  {
    id: 'incident',
    published: '2026-12-15',
    tr: {
      slug: 'dora-olay-bildirimi',
      title: 'DORA Büyük ICT Olay Bildirimi: 4 Saat, 72 Saat, 1 Ay',
      desc: 'DORA m.19 ve (AB) 2025/301 uyarınca büyük ICT olayı bildirim süreleri: ilk bildirim, ara rapor, nihai rapor. Resmi metne dayalı özet.',
      h1: 'DORA büyük ICT olay bildirimi: süreler ve üç rapor',
      lead: 'Finansal kuruluşlar büyük ICT olaylarını yetkili makama üç aşamada bildirir. Süreler DORA’nın kendisinde değil, tamamlayıcı düzenleyici teknik standartta yer alır.',
      sections: [
        { h: 'Ne zaman uygulanır?', p: ['DORA (AB) 2022/2554, 17 Ocak 2025’ten itibaren uygulanır (m.64). Madde 19(1) uyarınca finansal kuruluşlar büyük ICT ile ilgili olayları ilgili yetkili makama bildirir.'] },
        { h: 'Üç rapor (madde 19/4)', ul: [
          'İlk bildirim.',
          'Ara rapor: asıl olayın durumu ya da olay yönetimi yeni bilgiyle önemli ölçüde değiştiğinde; sonrasında, uygun olduğunda güncellenmiş bildirimler ve yetkili makamın özel talebi.',
          'Nihai rapor: kök neden analizi tamamlandığında ve gerçek etki rakamları tahminlerin yerini alabildiğinde; azaltım önlemleri uygulanmış olsa da olmasa da.',
        ] },
        { h: 'Süreler ((AB) 2025/301, madde 5)', ul: [
          'İlk bildirim: olay büyük olarak sınıflandırıldıktan sonra en geç 4 saat içinde ve her durumda kuruluşun olaydan haberdar olmasından itibaren en geç 24 saat içinde.',
          'Ara rapor: ilk bildirimin sunulmasından itibaren en geç 72 saat içinde.',
          'Nihai rapor: ara raporun (varsa son güncellenmiş ara raporun) sunulmasından itibaren en geç bir ay içinde.',
        ], p: ['Olay, haberdar olunmasından sonraki 24 saat içinde büyük olarak sınıflandırılmamış, ancak daha sonra sınıflandırılmışsa ilk bildirim sınıflandırmadan itibaren 4 saat içinde yapılır (madde 5/2).'] },
        { h: 'Bildirimi dış hizmet sağlayıcıya yaptırmak', p: ['Kuruluş, bildirim yükümlülüğünü sektörel mevzuata uygun olarak üçüncü taraf bir hizmet sağlayıcıya yaptırabilir; bu durumda bildirim yükümlülüğünün yerine getirilmesinden tam sorumlu olmaya devam eder (madde 19/5).'] },
        { h: 'KontratBank DORA AI bunu nasıl ele alır?', ul: [
          'Paketin madde eşlemesinde madde 19; PRC-INC-02, PRC-INC-03, PRC-INC-04 ve PRC-INC-05 süreçleri ile CTL-INC-003, -004, -005, -006 ve -008 kontrollerine bağlıdır.',
          'PRC-INC-02, ilk bildirim için 4 saatlik süreyi tanımlar; yerel mevzuat daha uzun süre öngörse de DORA tabanı gevşetilmez (depo karar kaydı DR-001).',
        ], p: ['Eşleme, kurumun öz değerlendirme çıktısını besler; hukuki güvence ya da yetkili makam onayı anlamına gelmez.'] },
        { h: "Örnek olay zaman çizelgesi", p: ["Bir ödeme kesintisini inceleyen ekip, gözlem saatini karar saatinden ayrı tutabilir. Aşağıdaki saatler kurgusaldır ve yasal bildirim süresi göstermez."], ul: ["09.10 TSİ — İzleme sistemi ilk hatayı kaydetti. Kaynak kaydı OLY-17.","09.18 TSİ — Operasyon ekibi etkilenen kanalı doğruladı. İşlem sayısı henüz bilinmiyor.","09.40 TSİ — Olay yöneticisi sınıflandırma kararını ve gerekçesini ayrı bir kayda ekledi.","Devir sırasında son doğrulanan bilgiyi, açık soruyu ve yanıtı kimin takip edeceğini belirtin."] },
      ],
      note: 'Bu sayfa resmi metinlerin özetidir ve hukuki görüş değildir. Güncel metin ve olayın hangi ölçütlerle “büyük” sayılacağı için aşağıdaki resmi kaynaklara bakın.',
      sourcesH: 'Kaynaklar',
      sourceKeys: ['dora', 'rts301'],
    },
    en: {
      slug: 'dora-incident-reporting',
      title: 'DORA Major ICT Incident Reporting: 4 Hours, 72 Hours, 1 Month',
      desc: 'Time limits for DORA Article 19 major ICT incident reports under Delegated Regulation (EU) 2025/301: initial, intermediate and final report.',
      h1: 'DORA major ICT incident reporting: time limits and the three reports',
      lead: 'Financial entities report major ICT-related incidents to the competent authority in three stages. The time limits are not in DORA itself; they are set in a supplementing regulatory technical standard.',
      sections: [
        { h: 'When does it apply?', p: ['DORA, Regulation (EU) 2022/2554, applies from 17 January 2025 (Article 64). Under Article 19(1), financial entities report major ICT-related incidents to the relevant competent authority.'] },
        { h: 'The three reports (Article 19(4))', ul: [
          'An initial notification.',
          'An intermediate report: when the status of the original incident or its handling has changed significantly based on new information, followed as appropriate by updated notifications and on the competent authority’s specific request.',
          'A final report: when the root cause analysis has been completed, regardless of whether mitigation measures have been implemented, and when actual impact figures are available to replace estimates.',
        ] },
        { h: 'Time limits (Delegated Regulation (EU) 2025/301, Article 5)', ul: [
          'Initial notification: as early as possible, within four hours from the classification of the incident as major and no later than 24 hours from the moment the entity became aware of it.',
          'Intermediate report: at the latest within 72 hours from the submission of the initial notification.',
          'Final report: no later than one month after the submission of the intermediate report or, where applicable, the latest updated intermediate report.',
        ], p: ['If an incident was not classified as major within 24 hours of awareness but is classified as major later, the initial notification is due within four hours of that classification (Article 5(2)).'] },
        { h: 'Outsourcing the reporting', p: ['A financial entity may outsource reporting to a third-party service provider in accordance with Union and national sectoral law, and remains fully responsible for fulfilling the reporting requirements (Article 19(5)).'] },
        { h: 'How KontratBank DORA AI handles this', ul: [
          'In the package’s article mapping, Article 19 is tied to processes PRC-INC-02, PRC-INC-03, PRC-INC-04 and PRC-INC-05 and controls CTL-INC-003, -004, -005, -006 and -008.',
          'PRC-INC-02 defines the four-hour clock for the initial notification; even where local rules allow longer, the DORA baseline is not relaxed (decision record DR-001 in the repository).',
        ], p: ['The mapping feeds the institution’s self-assessment output; it is not a legal assurance or an authority’s approval.'] },
        { h: "Example incident timeline", p: ["A payments team can record the first observation separately from the classification decision. These fictional times illustrate an internal log and do not represent reporting deadlines."], ul: ["09:10 TRT — Monitoring recorded the first error under event OLY-17.","09:18 TRT — Operations confirmed the affected payment channel. The transaction count was still unknown.","09:40 TRT — The incident manager recorded the classification decision and its rationale separately.","At handover, identify the latest confirmed fact, the open question and the person following it up."] },
      ],
      note: 'This page summarises the official texts and is not legal advice. For the current text and for the criteria that make an incident “major”, see the official sources below.',
      sourcesH: 'Sources',
      sourceKeys: ['dora', 'rts301'],
    },
  },
  {
    id: 'thirdparty',
    published: '2026-12-15',
    tr: {
      slug: 'dora-bilgi-kaydi-ucuncu-taraf',
      title: 'DORA Bilgi Kaydı (RoI) ve Üçüncü Taraf ICT Riski',
      desc: 'DORA m.28-30: ICT üçüncü taraf hizmet sağlayıcıları için bilgi kaydı, yıllık raporlama ve sözleşme unsurları. Resmi metne dayalı özet.',
      h1: 'DORA bilgi kaydı ve üçüncü taraf ICT riski (madde 28-30)',
      lead: 'DORA, ICT hizmetlerini dışarıdan alan kuruluşlardan tüm sözleşmesel ilişkilerin kaydını tutmasını, sözleşmelerde asgari unsurlara yer vermesini ve yoğunlaşma riskini değerlendirmesini ister.',
      sections: [
        { h: 'Bilgi kaydı (madde 28/3)', p: ['Finansal kuruluşlar, ICT üçüncü taraf hizmet sağlayıcılarının sunduğu ICT hizmetlerinin kullanımına ilişkin tüm sözleşmesel düzenlemeler için bir bilgi kaydı tutar ve günceller. Kayıtta, kritik ya da önemli işlevleri destekleyen hizmetleri kapsayan düzenlemeler ile kapsamayanlar ayrı gösterilir.'] },
        { h: 'Raporlama ve şablonlar', ul: [
          'Kuruluşlar yetkili makamlara en az yılda bir, yeni düzenlemelerin sayısı, ICT üçüncü taraf hizmet sağlayıcı kategorileri, sözleşme türleri ve sunulan ICT hizmet ve işlevleri hakkında rapor verir.',
          'Yetkili makam talep ettiğinde tam bilgi kaydı sunulur.',
          'Kaydın standart şablonları (AB) 2024/2956 uygulama teknik standardında yer alır.',
        ] },
        { h: 'Sözleşmenin asgari unsurları (madde 30)', ul: [
          'Taraf hak ve yükümlülükleri yazılı olarak açıkça belirlenir; hizmet seviyesi anlaşmaları dahil tam sözleşme, tek bir yazılı belgede bulunur (30/1).',
          'Tüm işlevlerin ve ICT hizmetlerinin tam tanımı ve alt yüklenici kullanımına izin verilip verilmediği ile koşulları (30/2-a).',
          'Hizmetin sunulacağı ve verinin işleneceği yerler (30/2-b).',
          'Kritik ya da önemli işlevleri destekleyen hizmetlerde ayrıca, nicel ve nitel performans hedeflerini içeren tam hizmet seviyesi tanımları gibi ek unsurlar (30/3).',
        ] },
        { h: 'Yoğunlaşma riski (madde 29)', p: ['Madde 29, kuruluş düzeyinde ICT yoğunlaşma riskinin ön değerlendirmesini düzenler.'] },
        { h: 'DORA sözleşme analizi için kontrol listesi', p: ['Her yanıtın yanına sözleşme maddesini veya ek numarasını yazın. Eksik bilgiler için bir sorumlu ve hedef tarih belirleyin. Bu örnek liste tek başına uyumu kanıtlamaz.'], ul: [
          'Hizmet hangi işlevi destekliyor? İşlevin kritik veya önemli olup olmadığına ilişkin karar bilgi kaydıyla tutarlı mı?',
          'Hizmetin sunulduğu ve verilerin işlendiği ülkeler hangileri? Yedeklerin saklandığı yer ve değişiklik bildirim süreci açık mı?',
          'İki ayrı tedarikçi aynı bulut altyapısına mı bağlı? Ortak bir kesintide hangi hizmetler birlikte durur?',
          'Bir olayda sağlayıcıya hangi kanaldan ulaşılır? Destek kapsamı ve varsa maliyetler hangi ekte yer alıyor?',
          'Kritik veya önemli işlevlerde denetim hakkı nasıl kullanılacak? Sağlayıcı değişirse verileri kim, hangi formatta ve ne kadar sürede aktaracak?',
        ] },
        { h: 'KontratBank DORA AI bunu nasıl ele alır?', ul: [
          'Paketin madde eşlemesinde madde 28 PRC-TPP-01, PRC-TPP-02 ve PRC-TPP-04 süreçlerine; madde 30 PRC-TPP-03 sürecine ve CTL-TPP-004 kontrolüne; madde 29 PRC-TPP-02 ve PRC-TPP-06 süreçlerine bağlıdır.',
          'Pakette bilgi kaydı (RoI) kayıt defteri ve CSV dışa aktarma ile madde 30 sözleşme boşluk analizörü bulunur.',
        ], p: ['Bunlar kurumun kendi değerlendirmesini kolaylaştıran araçlardır; hukuki güvence vermez.'] },
        { h: "DORA bilgi kaydı için örnek tutarlılık kontrolü", p: ["Kurgusal bir yedekleme hizmetinde sözleşme, envanter ve hizmet sahibi kayıtlarını karşılaştırın. Bu örnek iç kontrol amaçlıdır. Resmî şablonların yerini tutmaz."], ul: ["Sözleşme S-42 iki hizmeti kapsıyor. Envanterde yalnızca dosya yedekleme görünüyor.","Hizmet sahibi ikinci hizmetin arşiv saklama olduğunu doğruluyor. İmzalı ekin sürümünü ve yürürlük tarihini kontrol edin.","Arşiv hizmeti aktifse ilgili kaydı sözleşme ile ilişkilendirin. Farkın nasıl kapatıldığını ikinci bir kişiye doğrulatın."] },
      ],
      note: 'Bu sayfa resmi metinlerin özetidir ve hukuki görüş değildir. Sözleşme unsurlarının tam listesi için aşağıdaki resmi kaynaklara bakın.',
      sourcesH: 'Kaynaklar',
      sourceKeys: ['dora', 'its2956'],
    },
    en: {
      slug: 'dora-register-of-information',
      title: 'DORA Register of Information and ICT Third-Party Risk',
      desc: 'DORA Articles 28–30: register of information for ICT third-party providers, yearly reporting and key contract provisions, from the official text.',
      h1: 'DORA register of information and ICT third-party risk (Articles 28–30)',
      lead: 'DORA requires entities that buy ICT services to keep a record of all contractual arrangements, to include minimum elements in those contracts and to assess ICT concentration risk.',
      sections: [
        { h: 'Register of information (Article 28(3))', p: ['Financial entities maintain and update a register of information on all contractual arrangements on the use of ICT services provided by ICT third-party service providers. Arrangements covering ICT services that support critical or important functions are distinguished from those that do not.'] },
        { h: 'Reporting and templates', ul: [
          'Entities report at least yearly to the competent authorities on the number of new arrangements, the categories of ICT third-party service providers, the type of contractual arrangements and the ICT services and functions provided.',
          'The full register is made available to the competent authority on request.',
          'Standard templates for the register are laid down in Implementing Regulation (EU) 2024/2956.',
        ] },
        { h: 'Key contractual provisions (Article 30)', ul: [
          'Rights and obligations of both parties are set out in writing; the full contract, including service level agreements, is documented in one written document (30(1)).',
          'A clear and complete description of all functions and ICT services, and whether subcontracting is permitted and on what conditions (30(2)(a)).',
          'The locations where services are provided and data is processed (30(2)(b)).',
          'For services supporting critical or important functions, additional elements such as full service level descriptions with precise quantitative and qualitative performance targets (30(3)).',
        ] },
        { h: 'Concentration risk (Article 29)', p: ['Article 29 covers the preliminary assessment of ICT concentration risk at entity level.'] },
        { h: 'DORA contract review checklist', p: ['Record the clause or appendix number beside each answer. Assign an owner and a due date to each gap. This sample checklist alone cannot establish compliance.'], ul: [
          'Which function does the service support? Does the register reflect the decision on whether that function is critical or important?',
          'Where does the provider deliver the service and process data? Check backup locations and how the provider communicates changes.',
          'Do two vendors rely on the same cloud infrastructure? Which services could fail together during an outage?',
          'How do you reach the provider during an incident? Which appendix describes the assistance available and any costs?',
          'For critical or important functions, how can you exercise audit rights? If you switch providers, who transfers the data, in what format and within what timeframe?',
        ] },
        { h: 'How KontratBank DORA AI handles this', ul: [
          'In the package’s article mapping, Article 28 is tied to processes PRC-TPP-01, PRC-TPP-02 and PRC-TPP-04; Article 30 to process PRC-TPP-03 and control CTL-TPP-004; Article 29 to PRC-TPP-02 and PRC-TPP-06.',
          'The package includes a register-of-information (RoI) registry with CSV export and an Article 30 contract gap analyzer.',
        ], p: ['These are tools that support the institution’s own assessment; they do not provide legal assurance.'] },
        { h: "Example DORA register of information reconciliation", p: ["For a fictional backup provider, compare the contract with the service inventory and the service owner’s records. This internal check does not replace the official templates."], ul: ["Contract S-42 covers two services. The inventory lists only file backup.","The service owner identifies archive retention as the second service. Check the version and effective date of the signed annex.","If archive retention is active, link its record to the contract. Ask a second reviewer to verify how the discrepancy was resolved."] },
      ],
      note: 'This page summarises the official texts and is not legal advice. For the full list of contractual elements, see the official sources below.',
      sourcesH: 'Sources',
      sourceKeys: ['dora', 'its2956'],
    },
  },
  {
    id: 'turkey',
    published: '2026-12-15',
    tr: {
      slug: 'dora-ve-bddk-uyum',
      title: 'DORA ve BDDK: Türkiye’deki Kurumlar İçin Uyum Çerçevesi',
      desc: 'DORA bir AB tüzüğüdür. Türkiye’deki bankalar ve ödeme kuruluşları için DORA tabanı ile BDDK, TCMB ve KVKK yükümlülüklerinin birlikte ele alınması.',
      h1: 'DORA ve BDDK: iki katmanlı uyum yaklaşımı',
      lead: 'DORA bir AB tüzüğüdür; Türkiye’deki kuruluşlar BDDK, TCMB, SEDDK, SPK ve KVKK Kurulu düzenlemelerine tabidir. Bu sayfa, paketin bu iki katmanı nasıl birleştirdiğini anlatır.',
      sections: [
        { h: 'DORA kime uygulanır?', p: ['DORA tamamen bağlayıcıdır ve üye devletlerde doğrudan uygulanır (madde 64). Türkiye’de yerleşik bir kurumun DORA kapsamına girip girmediği (ör. AB’de faaliyet gösteren iştirakler ya da AB’deki finansal kuruluşlara hizmet sunulması) kurumun hukuk biriminin yapacağı bir kapsam analizidir; bu sayfa o kararı vermez.'] },
        { h: 'İki katman: en katı olan kazanır', p: ['Paketin yerel mevzuat eşlemesi şu ilkeye dayanır: DORA taban çizgisi ile yerel mevzuat birleşir ve kurumun uygulayacağı kural en katı olandır. Yerel mevzuat DORA’nın altına inemez, üstüne çıkabilir. Süre farkında karar (DR-001) DORA sürelerinin uygulanması, taban çizgisinin gevşetilmemesidir; gevşeten bir süre geçersiz sayılır ve ilgili kapıyı düşürür.'] },
        { h: 'Konu bazında eşleme', ul: [
          'ICT risk yönetim çerçevesi (m.6) ve varlık envanteri (m.8): eşlemede BDDK’nın bilgi sistemleri ve elektronik bankacılık yönetmeliği başlıca yerel çerçeve olarak yer alır.',
          'Olay bildirimi (m.19): BDDK; ödeme kuruluşları için (m.23 ile ilgili olarak) TCMB kanalı ayrıca eklenir.',
          'Üçüncü taraf hizmetler (m.28-30): BDDK’nın destek hizmeti ve bulut bilişim düzenlemeleri.',
          'Kişisel veri ihlali: DORA’da ayrı karşılığı yoktur; 6698 sayılı KVKK kapsamında ayrı bir bildirim yükümlülüğü olarak ele alınır.',
          'Sigorta ve emeklilik için SEDDK, kripto varlık hizmet sağlayıcıları için SPK, bilgi paylaşımı için USOM ve sektörel SOME’ler eşlemede ilgili otorite olarak geçer.',
        ] },
        { h: 'Eşleme hakkında önemli uyarı', p: ['Paketin yerel mevzuat dosyası (docs/local-equivalents-TR.md), mevzuat atıflarının ve sürelerin çoğunu kurulum sırasında hukuk ve uyum birimiyle teyit edilmesi gereken satırlar olarak işaretler. Bu sayfa belirli bir yönetmelik maddesinin içeriğini ya da süresini doğrulamaz.'] },
        { h: 'Pakette nasıl çalışır?', ul: [
          'Yerel ek süreler SLA geçersiz kılma dosyasıyla tanımlanır; DORA süresinden uzun bir değer “gevşetme” sayılır ve ilgili kapıyı düşürür.',
          'AB’ye özgü kurumsal gözetim maddeleri (madde 31-44) için eşlemede doğrudan yerel muadil işaretlenmediğinden ilgili süreç ve rol pasif moda alınır.',
        ] },
        { h: "DORA ve BDDK kontrol eşleştirme örneği", p: ["Bir banka, tedarikçi erişiminin gözden geçirilmesini iki ayrı kapsamda değerlendirirken aşağıdaki çalışma kaydını kullanabilir. Örnek, iki düzenlemenin eşdeğer olduğunu varsaymaz."], ul: ["Kontrol sorusu — Ayrılan tedarikçi çalışanının erişimi ne zaman kapatıldı?","Kanıt — Ayrılış bildirimi ile erişim kapatma kaydını aynı kullanıcı ve zaman dilimi üzerinden karşılaştırın.","Değerlendirme — Her kapsam için ilgili metni, kanıtın karşıladığı kısmı ve açık noktayı ayrı yazın. Eksik kanıt için sorumlu ve takip tarihi belirleyin."] },
      ],
      note: 'Bu sayfa hukuki görüş değildir. Yerel mevzuat atıfları ve süreler kurulumda kurumun hukuk ve uyum birimiyle teyit edilmelidir.',
      sourcesH: 'Kaynaklar',
      sourceKeys: ['dora'],
    },
    en: {
      slug: 'dora-and-turkish-regulation',
      title: 'DORA and BDDK: a Two-Layer Approach for Turkish Institutions',
      desc: 'DORA is an EU regulation. How the package combines the DORA baseline with BDDK, CBRT and KVKK obligations for banks and payment institutions in Türkiye.',
      h1: 'DORA and BDDK: a two-layer compliance approach',
      lead: 'DORA is an EU regulation; institutions in Türkiye are subject to BDDK, CBRT, SEDDK, SPK and KVKK Board rules. This page explains how the package combines the two layers.',
      sections: [
        { h: 'Who does DORA apply to?', p: ['DORA is binding in its entirety and directly applicable in the Member States (Article 64). Whether an institution established in Türkiye falls within DORA’s scope (for example through an EU subsidiary, or by providing services to financial entities in the EU) is a scoping analysis for the institution’s legal team; this page does not make that call.'] },
        { h: 'Two layers: the stricter rule wins', p: ['The package’s local-law mapping rests on one principle: the DORA baseline and local rules combine, and the rule the institution applies is the stricter one. Local rules cannot go below DORA but can go above it. On time limits, decision DR-001 applies the DORA limits and does not relax the baseline; a longer value counts as a relaxation and fails the relevant gate.'] },
        { h: 'Mapping by topic', ul: [
          'ICT risk management framework (Art. 6) and asset inventory (Art. 8): in the mapping, BDDK’s information systems and electronic banking regulation is the main local framework.',
          'Incident reporting (Art. 19): BDDK; for payment institutions (relating to Art. 23) a CBRT channel is added.',
          'Third-party services (Art. 28–30): BDDK’s outsourcing (support services) and cloud computing rules.',
          'Personal data breaches: no separate counterpart in DORA; handled as a separate notification duty under Law No. 6698 (KVKK).',
          'SEDDK for insurance and pensions, SPK for crypto-asset service providers, and USOM and sector CERTs for information sharing appear in the mapping as the relevant authorities.',
        ] },
        { h: 'Important caveat about the mapping', p: ['The package’s local-law file (docs/local-equivalents-TR.md) marks most legal references and time limits as rows that must be confirmed with the institution’s legal and compliance team during setup. This page does not verify the content or time limit of any specific Turkish regulation article.'] },
        { h: 'How it works in the package', ul: [
          'Additional local time limits are defined in an SLA override file; a value longer than the DORA limit counts as a relaxation and fails the relevant gate.',
          'For the EU-specific oversight articles (Articles 31–44), no direct local counterpart is marked in the mapping, so the related process and role run in passive mode.',
        ] },
        { h: "Example of mapping a control across DORA and BDDK reviews", p: ["A bank reviewing vendor access can reuse the following working note while assessing each framework separately. The example assumes no equivalence between the two frameworks."], ul: ["Control question — When was access disabled for a departing vendor employee?","Evidence — Match the departure notice to the access revocation record using the same user identifier and time zone.","Review — For each framework, document the relevant provision, what the evidence demonstrates and what remains open. Assign an owner and review date for missing evidence."] },
      ],
      note: 'This page is not legal advice. Local-law references and time limits must be confirmed with the institution’s legal and compliance team during setup.',
      sourcesH: 'Sources',
      sourceKeys: ['dora'],
    },
  },
];
