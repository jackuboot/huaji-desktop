import type { Lang } from './languages';

/**
 * Common flower names used in filenames and small vision models, localized to the UI language.
 * When the model already answers in the selected language, the original string passes through.
 */
export const FLOWER_NAMES: Record<string, Partial<Record<Lang, string>>> = {
  sunflower: {
    zh: '向日葵', en: 'Sunflower', ja: 'ひまわり', es: 'Girasol', fr: 'Tournesol', de: 'Sonnenblume',
  },
  rose: { zh: '玫瑰', en: 'Rose', ja: 'バラ', es: 'Rosa', fr: 'Rose', de: 'Rose' },
  tulip: { zh: '郁金香', en: 'Tulip', ja: 'チューリップ', es: 'Tulipán', fr: 'Tulipe', de: 'Tulpe' },
  lily: { zh: '百合', en: 'Lily', ja: 'ユリ', es: 'Lirio', fr: 'Lys', de: 'Lilie' },
  peony: { zh: '牡丹', en: 'Peony', ja: 'ボタン', es: 'Peonía', fr: 'Pivoine', de: 'Pfingstrose' },
  lotus: { zh: '荷花', en: 'Lotus', ja: 'ハス', es: 'Loto', fr: 'Lotus', de: 'Lotus' },
  chrysanthemum: { zh: '菊花', en: 'Chrysanthemum', ja: 'キク', es: 'Crisantemo', fr: 'Chrysanthème', de: 'Chrysantheme' },
  orchid: { zh: '兰花', en: 'Orchid', ja: 'ラン', es: 'Orquídea', fr: 'Orchidée', de: 'Orchidee' },
  daisy: { zh: '雏菊', en: 'Daisy', ja: 'ヒナギク', es: 'Margarita', fr: 'Pâquerette', de: 'Gänseblümchen' },
  lavender: { zh: '薰衣草', en: 'Lavender', ja: 'ラベンダー', es: 'Lavanda', fr: 'Lavande', de: 'Lavendel' },
  hydrangea: { zh: '绣球花', en: 'Hydrangea', ja: 'アジサイ', es: 'Hortensia', fr: 'Hortensia', de: 'Hortensie' },
  carnation: { zh: '康乃馨', en: 'Carnation', ja: 'カーネーション', es: 'Clavel', fr: 'Œillet', de: 'Nelke' },
  marigold: { zh: '万寿菊', en: 'Marigold', ja: 'マリーゴールド', es: 'Caléndula', fr: 'Souci', de: 'Ringelblume' },
  poppy: { zh: '虞美人', en: 'Poppy', ja: 'ケシ', es: 'Amapola', fr: 'Coquelicot', de: 'Mohn' },
  iris: { zh: '鸢尾花', en: 'Iris', ja: 'アヤメ', es: 'Iris', fr: 'Iris', de: 'Schwertlilie' },
  magnolia: { zh: '玉兰', en: 'Magnolia', ja: 'モクレン', es: 'Magnolia', fr: 'Magnolia', de: 'Magnolie' },
  camellia: { zh: '山茶花', en: 'Camellia', ja: 'ツバキ', es: 'Camelia', fr: 'Camélia', de: 'Kamelie' },
  jasmine: { zh: '茉莉', en: 'Jasmine', ja: 'ジャスミン', es: 'Jazmín', fr: 'Jasmin', de: 'Jasmin' },
  gardenia: { zh: '栀子花', en: 'Gardenia', ja: 'クチナシ', es: 'Gardenia', fr: 'Gardénia', de: 'Gardenie' },
  'plum blossom': { zh: '梅花', en: 'Plum Blossom', ja: 'ウメ', es: 'Flor de ciruelo', fr: 'Fleur de prunier', de: 'Pflaumenblüte' },
  'cherry blossom': { zh: '樱花', en: 'Cherry Blossom', ja: 'サクラ', es: 'Cerezo en flor', fr: 'Fleur de cerisier', de: 'Kirschblüte' },
  dandelion: { zh: '蒲公英', en: 'Dandelion', ja: 'タンポポ', es: 'Diente de león', fr: 'Pissenlit', de: 'Löwenzahn' },
  violet: { zh: '紫罗兰', en: 'Violet', ja: 'スミレ', es: 'Violeta', fr: 'Violette', de: 'Veilchen' },
  'forget-me-not': { zh: '勿忘我', en: 'Forget-me-not', ja: 'ワスレナグサ', es: 'Nomeolvides', fr: 'Myosotis', de: 'Vergissmeinnicht' },
  gerbera: { zh: '非洲菊', en: 'Gerbera', ja: 'ガーベラ', es: 'Gerbera', fr: 'Gerbera', de: 'Gerbera' },
  begonia: { zh: '秋海棠', en: 'Begonia', ja: 'ベゴニア', es: 'Begonia', fr: 'Bégonia', de: 'Begonie' },
  cosmos: { zh: '波斯菊', en: 'Cosmos', ja: 'コスモス', es: 'Cosmos', fr: 'Cosmos', de: 'Kosmea' },
  aster: { zh: '紫菀', en: 'Aster', ja: 'アスター', es: 'Aster', fr: 'Aster', de: 'Aster' },
  freesia: { zh: '小苍兰', en: 'Freesia', ja: 'フリージア', es: 'Fresia', fr: 'Freesia', de: 'Freesie' },
  'calla lily': { zh: '马蹄莲', en: 'Calla Lily', ja: 'カラー', es: 'Cala', fr: 'Calla', de: 'Calla' },
  anemone: { zh: '银莲花', en: 'Anemone', ja: 'アネモネ', es: 'Anémona', fr: 'Anémone', de: 'Anemone' },
  ranunculus: { zh: '花毛茛', en: 'Ranunculus', ja: 'ラナンキュラス', es: 'Ranúnculo', fr: 'Renoncule', de: 'Ranunkel' },
};

const ALIASES: Record<string, string> = {
  helianthus: 'sunflower',
  'sun flower': 'sunflower',
};

export function flowerName(raw: unknown, lang: Lang): string {
  const text = String(raw || '').trim();
  const key = text.toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  const canonical = ALIASES[key] || key;
  const exact = FLOWER_NAMES[canonical];
  if (exact?.[lang]) return exact[lang] as string;
  // Recognize a flower name already returned in another language so switching UI
  // language also translates previously identified flowers.
  const lower = text.toLowerCase();
  for (const localized of Object.values(FLOWER_NAMES)) {
    if (Object.values(localized).some((v) => v && v.toLowerCase() === lower) && localized[lang]) {
      return localized[lang] as string;
    }
  }
  for (const [name, localized] of Object.entries(FLOWER_NAMES)) {
    if (key.includes(name) && localized?.[lang]) return localized[lang] as string;
  }
  return text;
}
