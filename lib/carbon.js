'use strict';
// Brand catalogue rendered by the existing CRM landing. No independent form or customer database.
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const root = '/img/carbon/';
const divisions = [
  {id:'audio', logo:'AUDIO', name:'Автозвук и мультимедиа', intro:'От установки динамиков до точной настройки всей системы.', link:'/avtozvuk', linkText:'О нашем автозвуке', hero:'division-audio',
  cards:[
    ['A01-BS-Audio-Speakers','Установка акустики','Автозвук'],
    ['A02-BS-Audio-Subwoofer','Установка сабвуфера','Автозвук'],
    ['A03-BS-Audio-Amplifiers','Установка усилителей','Автозвук'],
    ['A04-BS-Audio-DSP','Настройка DSP','Автозвук'],
    ['A05-BS-Audio-Multimedia','Магнитолы и мультимедиа','Магнитолы и мультимедиа'],
    ['A06-BS-Audio-Soundproofing','Шумоизоляция','Шумоизоляция'],
    ['A07-BS-Audio-Cameras','Камеры и регистраторы','Камеры и регистраторы'],
  ]},
  {id:'security',logo:'SECURITY',name:'Охрана и комфорт',intro:'Официальная продажа и установка StarLine и Pandora. Подбираем по автомобилю и совместимости.',link:'/signalizacii',linkText:'Модели и цены из CRM',hero:'division-security',
  cards:[
    ['S01-BS-Security-StarLine','Установка StarLine','Сигнализации и автозапуск'],
    ['S02-BS-Security-Pandora','Установка Pandora','Сигнализации и автозапуск'],
    ['S03-BS-Security-Remote-Start','Автозапуск','Сигнализации и автозапуск'],
    ['S04-BS-Security-GPS','GPS-мониторинг','Сигнализации и автозапуск'],
    ['S05-BS-Security-Diagnostics','Диагностика и доработки','Диагностика и доработки'],
  ]},
  {id:'detailing',logo:'DETAILING',name:'Детейлинг и защита',intro:'Внимание к каждой поверхности. Подбираем уход и защиту с учётом состояния автомобиля.',hero:'division-detailing',
  cards:[
    ['01-BS-Detailing-Wash','Детейлинг-мойка','Детейлинг'],
    ['02-BS-Detailing-Polishing','Полировка кузова','Детейлинг'],
    ['03-BS-Detailing-Ceramic','Керамическое покрытие','Детейлинг'],
    ['04-BS-Detailing-PPF','Антигравийная плёнка','Защитная плёнка'],
    ['05-BS-Detailing-Interior','Химчистка салона','Детейлинг'],
    ['06-BS-Detailing-Leather','Уход за кожей','Детейлинг'],
    ['07-BS-Detailing-Headlights','Полировка фар','Детейлинг'],
    ['08-BS-Detailing-Anti-Rain','Антидождь','Детейлинг'],
  ]},
  {id:'print',logo:'3DPRINT',name:'3D-моделирование и производство',intro:'Детали под задачу: от цифровой модели до готового изделия.',hero:'division-print',
  cards:[
    ['D01-BS-3DPrint-Modeling','3D-моделирование','3D-печать'],
    ['D02-BS-3DPrint-Printing','3D-печать','3D-печать'],
    ['D03-BS-3DPrint-Audio-Mounts','Подиумы и проставки','3D-печать'],
    ['D04-BS-3DPrint-Parts','Детали по образцу','3D-печать'],
  ]},
];
const hxCards = [
  ['H01-BS-HarmoniX-Measurements','Измерения','Импульс, АЧХ и фаза'],
  ['H02-BS-HarmoniX-Alignment','Временное согласование','Расчёт задержек каналов'],
  ['H03-BS-HarmoniX-Crossover','Кроссоверы','Подбор и уточнение стыков'],
  ['H04-BS-HarmoniX-EQ','Эквализация','Коррекция по целевой кривой'],
];
const brand = (name,cls='') => '<img class="carbon-logo '+cls+'" src="'+root+'logo-'+name+'.webp" alt="BS '+esc(name)+'" width="550" height="200">';
function hero() {
 return `<section class="carbon-hero"><div class="wrap carbon-hero-in">
 <div class="carbon-hero-copy"><p class="carbon-eyebrow"><i></i> АНГАРСК · АВТОЦЕНТР</p><h1>ТВОЙ АВТО.<br><em>НАШ ХАРАКТЕР.</em></h1>
 <p class="carbon-lead">Звук, защита, внешний вид и технологии. Четыре направления, одна команда BOOMSYSTEM.</p>
 <div class="carbon-actions"><a class="btn btn-gold" href="#order" data-lead-open>Обсудить проект <span aria-hidden="true">↗</span></a><a class="btn btn-line" href="/raboty">Наши работы</a></div>
 <div class="carbon-proof"><span>Работа по замерам</span><span>Заказ-наряд и гарантия</span><span>Фотоотчёт</span></div></div>
 <div class="carbon-hero-art"><img src="${root}hero.webp" alt="Карбоновый диффузор акустической системы в лаймовом свете" fetchpriority="high" width="1850" height="793"><div class="carbon-art-label"><b>BS / ENGINEERING</b><span>ЗВУК · ЗАЩИТА · УХОД · 3D</span></div></div>
 </div></section>`;
}
function catalogue({only}={}) {
 const chosen = only ? divisions.filter(d=>d.id===only) : divisions;
 const quick = chosen.map(d=>`<a class="carbon-division-link" href="#bs-${d.id}"><img src="${root}${d.hero}.webp" alt="" loading="lazy" decoding="async"><span><small>НАПРАВЛЕНИЕ</small><b>BS ${d.logo}</b><i>${esc(d.name)}</i></span><i class="carbon-arrow" aria-hidden="true">↘</i></a>`).join('');
 const blocks = chosen.map(d=>`<section class="carbon-division" id="bs-${d.id}"><div class="carbon-division-head">${brand(d.logo)}
 <div><h2>${esc(d.name)}</h2><p>${esc(d.intro)}</p></div>${d.link && !only ? `<a class="btn btn-line" href="${d.link}">${esc(d.linkText)} →</a>` : ''}</div>
 <div class="carbon-cards">${d.cards.map(([file,title,svc])=>`<article class="carbon-card"><a class="carbon-card-img" href="/kontakty?svc=${encodeURIComponent(svc)}&amp;detail=${encodeURIComponent(title)}#order" data-carbon-pick data-pick="${esc(svc)}" data-detail="${esc(title)}" aria-label="Обсудить: ${esc(title)}"><img src="${root}${file}.webp" width="960" height="960" alt="${esc(title)}" loading="lazy" decoding="async"></a><div class="carbon-card-bottom"><h3>${esc(title)}</h3><button type="button" class="carbon-card-cta" data-pick="${esc(svc)}" data-detail="${esc(title)}" aria-label="Записаться: ${esc(title)}">Записаться <span aria-hidden="true">↗</span></button></div></article>`).join('')}</div></section>`).join('');
 return only ? `<section class="carbon-catalog carbon-catalog-single" id="directions"><div class="wrap">${blocks}</div></section>` : `<section class="carbon-catalog" id="directions"><div class="wrap"><div class="carbon-heading"><p class="carbon-eyebrow"><i></i> ВЫБЕРИТЕ НАПРАВЛЕНИЕ</p><h2>ЧЕТЫРЕ СПЕЦИАЛИЗАЦИИ.</h2><p>Выберите нужную услугу — она появится в заявке автоматически. Стоимость и объём работ согласуем после уточнения задачи.</p></div><div class="carbon-division-nav">${quick}</div>${blocks}</div></section>`;
}
function hxGallery({full=false}={}) {
 return `<section class="carbon-hx" id="harmonix"><div class="wrap"><div class="carbon-hx-header"><div><p class="carbon-eyebrow"><i></i> СОБСТВЕННАЯ РАЗРАБОТКА</p><h2>BS <em>HarmoniX</em></h2><p>Программа для измерения, анализа и настройки автомобильного звука с DSP.</p></div>${full ? '' : '<a class="btn btn-gold" href="/bs-harmonix">О программе ↗</a>'}</div><div class="carbon-hx-grid">${hxCards.map(([file,title,sub])=>`<article><img src="${root}${file}.webp" width="960" height="960" alt="${esc(title)}" loading="lazy" decoding="async"><h3>${esc(title)}</h3><p>${esc(sub)}</p></article>`).join('')}</div><p class="carbon-note">Графика концептуальная: не скриншоты интерфейса и не результаты конкретных измерений.</p></div></section>`;
}
module.exports = {divisions, hero, catalogue, hxGallery};
