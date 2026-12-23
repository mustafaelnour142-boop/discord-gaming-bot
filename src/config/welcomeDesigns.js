'use strict';
/**
 * Welcome-card designs: layout templates + background photo presets.
 *
 * Every background preset is a real photograph from Unsplash (free to use
 * under the Unsplash licence) — no AI-generated imagery. URLs were verified
 * to load (HTTP 200 image/jpeg) when added. `custom` uses the admin's own
 * https image URL; `none` renders a colour gradient instead of a photo.
 */
const img = (id, w = 1600) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=${w}&q=80`;

const BACKGROUNDS = [
  { id: 'starry-mountains', ar: 'جبال ونجوم', en: 'Starry mountains', de: 'Berge & Sterne', url: img('1519681393784-d120267933ba') },
  { id: 'neon-city', ar: 'مدينة نيون ليلية', en: 'Neon city night', de: 'Neonstadt bei Nacht', url: img('1542051841857-5f90071e7989') },
  { id: 'gaming-setup', ar: 'مكتب قيمنق', en: 'Gaming setup', de: 'Gaming-Setup', url: img('1542751371-adc38448a05e') },
  { id: 'pc-neon', ar: 'تجميعة PC نيون', en: 'Neon PC build', de: 'Neon-PC', url: img('1555680202-c86f0e12f086') },
  { id: 'castle', ar: 'قلعة وضباب', en: 'Castle in mist', de: 'Burg im Nebel', url: img('1518709268805-4e9042af9f23') },
  { id: 'garden-tree', ar: 'حديقة وشجرة', en: 'Garden tree', de: 'Gartenbaum', url: img('1518495973542-4542c06a5843') },
  { id: 'fireworks', ar: 'ألعاب نارية', en: 'Fireworks', de: 'Feuerwerk', url: img('1533230408708-8f9f91d1235a') },
  { id: 'forest', ar: 'غابة', en: 'Forest', de: 'Wald', url: img('1441974231531-c6227db76b6e') },
  { id: 'misty-pines', ar: 'صنوبر وضباب', en: 'Misty pines', de: 'Kiefern im Nebel', url: img('1418065460487-3e41a6c84dc5') },
  { id: 'mountain-lake', ar: 'بحيرة جبلية', en: 'Mountain lake', de: 'Bergsee', url: img('1501785888041-af3ef285b470') },
  { id: 'sea-clouds', ar: 'قمم فوق السحاب', en: 'Peaks above clouds', de: 'Gipfel über Wolken', url: img('1506905925346-21bda4d32df4') },
  { id: 'beach', ar: 'شاطئ وغروب', en: 'Beach sunset', de: 'Strand & Sonnenuntergang', url: img('1507525428034-b723cf961d3e') },
  { id: 'desert', ar: 'صحراء وكثبان', en: 'Desert dunes', de: 'Wüstendünen', url: img('1473580044384-7ba9967e16a0') },
  { id: 'snow', ar: 'ثلج وشروق', en: 'Snow sunrise', de: 'Schnee & Sonnenaufgang', url: img('1483664852095-d6cc6870702d') },
  { id: 'flowers', ar: 'أزهار صفراء', en: 'Yellow flowers', de: 'Gelbe Blumen', url: img('1490750967868-88aa4486c946') },
  { id: 'stadium', ar: 'ملعب كرة قدم', en: 'Football stadium', de: 'Fußballstadion', url: img('1522778119026-d647f0596c20') },
  { id: 'city-bridge', ar: 'مدينة وجسر', en: 'City bridge', de: 'Stadt & Brücke', url: img('1533929736458-ca588d08c8be') },
  { id: 'savanna', ar: 'سافانا وغروب', en: 'Savanna sunset', de: 'Savanne & Sonnenuntergang', url: img('1516026672322-bc52d61a55d5') },
  { id: 'custom', ar: 'صورة مخصصة برابط', en: 'Custom image URL', de: 'Eigenes Bild (URL)', url: null },
  { id: 'none', ar: 'بدون صورة (تدرج لوني)', en: 'No photo (gradient)', de: 'Kein Foto (Verlauf)', url: null },
];

const TEMPLATES = [
  { id: 'classic', ar: 'كلاسيك — أفاتار في المنتصف', en: 'Classic — centred avatar', de: 'Klassisch — Avatar mittig' },
  { id: 'neon', ar: 'نيون قيمنق', en: 'Neon gaming', de: 'Neon-Gaming' },
  { id: 'minimal', ar: 'بسيط أنيق', en: 'Minimal elegant', de: 'Schlicht & elegant' },
  { id: 'side', ar: 'جانبي — أفاتار ونص', en: 'Side — avatar & text', de: 'Seitlich — Avatar & Text' },
  { id: 'cinematic', ar: 'سينمائي عريض', en: 'Cinematic wide', de: 'Cinematic breit' },
  { id: 'badge', ar: 'شارة دائرية', en: 'Circular badge', de: 'Rundes Abzeichen' },
  { id: 'glass', ar: 'زجاجي شفاف', en: 'Glass panel', de: 'Glas-Panel' },
  { id: 'banner', ar: 'بانر سفلي', en: 'Bottom banner', de: 'Unteres Banner' },
];

const backgroundById = (id) => BACKGROUNDS.find((b) => b.id === id) || null;
const templateById = (id) => TEMPLATES.find((t) => t.id === id) || TEMPLATES[0];
const thumb = (url) => (url ? url.replace('w=1600', 'w=480') : null);

module.exports = {
  BACKGROUNDS, TEMPLATES, backgroundById, templateById,
  backgroundIds: BACKGROUNDS.map((b) => b.id),
  templateIds: TEMPLATES.map((t) => t.id),
  publicList: () => ({
    templates: TEMPLATES,
    backgrounds: BACKGROUNDS.map((b) => ({ ...b, thumb: thumb(b.url) })),
  }),
};
