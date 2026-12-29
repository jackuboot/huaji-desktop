/**
 * Translate plain user choices (in any UI language) into a clean English prompt
 * for the local Stable Diffusion engine. Kept separate from UI rendering.
 */
(function () {
  const STYLE_EN = {
    minimal: 'minimal botanical wallpaper, clean negative space, fine paper texture',
    watercolor: 'delicate watercolor botanical illustration on textured paper',
    film: 'macro film photography, shallow depth of field, natural sunlight',
    inkwash: 'oriental ink wash painting, subtle brush strokes, rice paper',
    editorial: 'modern editorial flower photography, refined studio light, crisp detail',
  };
  const COMPOSITION_EN = {
    center: 'one single bloom centered, close-up petal detail',
    airy: 'one single bloom off-center, generous negative space',
    diagonal: 'one single bloom on a subtle diagonal stem, airy balance',
  };
  const BACKDROP_EN = {
    cream: 'soft cream paper background',
    light: 'diffuse soft light neutral backdrop',
    dark: 'muted dark charcoal backdrop, gentle rim light',
  };
  const BASE_NEGATIVE = 'multiple flowers, flower field, two flowers, bouquet, text, watermark, logo, blurry, low quality, deformed';

  /** Multilingual wish glossary: Chinese + English + Japanese + Spanish + French + German. */
  const WISH_GLOSSARY = [
    ['深红', 'deep crimson'], ['绯红', 'crimson red'], ['红色', 'red'], ['赤い', 'red'],
    ['rojo', 'red'], ['rouge', 'red'], ['rot', 'red'], ['red', 'red'],
    ['金黄', 'golden yellow'], ['黄色', 'yellow'], ['黄色い', 'yellow'],
    ['amarillo', 'yellow'], ['jaune', 'yellow'], ['gelb', 'yellow'], ['yellow', 'yellow'],
    ['白色', 'white'], ['白い', 'white'], ['blanco', 'white'], ['blanc', 'white'],
    ['weiß', 'white'], ['white', 'white'],
    ['粉色', 'soft pink'], ['ピンク', 'soft pink'], ['rosa', 'soft pink'], ['pink', 'soft pink'],
    ['紫色', 'purple'], ['紫', 'purple'], ['violeta', 'purple'], ['violet', 'purple'],
    ['lila', 'purple'], ['purple', 'purple'],
    ['蓝色', 'blue'], ['青い', 'blue'], ['azul', 'blue'], ['bleu', 'blue'],
    ['blau', 'blue'], ['blue', 'blue'],
    ['橙色', 'orange'], ['naranja', 'orange'], ['orange', 'orange'],
    ['绿色', 'green'], ['緑', 'green'], ['verde', 'green'], ['vert', 'green'],
    ['grün', 'green'], ['green', 'green'],
    ['黑色背景', 'deep black backdrop'], ['深色背景', 'dark charcoal backdrop'],
    ['濃い背景', 'dark charcoal backdrop'], ['fondo oscuro', 'dark charcoal backdrop'],
    ['fond sombre', 'dark charcoal backdrop'], ['dunkler hintergrund', 'dark charcoal backdrop'],
    ['dark background', 'dark charcoal backdrop'],
    ['米白背景', 'warm cream background'], ['浅色背景', 'soft pale background'],
    ['午后阳光', 'warm afternoon sunlight'], ['午後の光', 'warm afternoon sunlight'],
    ['luz de la tarde', 'warm afternoon sunlight'], ['lumière de l\'après-midi', 'warm afternoon sunlight'],
    ['nachmittagslicht', 'warm afternoon sunlight'], ['afternoon light', 'warm afternoon sunlight'],
    ['侧光', 'dramatic side light'], ['side light', 'dramatic side light'],
    ['晨光', 'soft morning light'], ['morning light', 'soft morning light'],
    ['柔光', 'soft diffused light'], ['soft light', 'soft diffused light'],
    ['逆光', 'backlit glow'], ['backlit', 'backlit glow'],
    ['露珠', 'tiny dewdrops'], ['rosée', 'tiny dewdrops'], ['tau', 'tiny dewdrops'], ['dewdrop', 'tiny dewdrops'],
    ['影子', 'soft shadow'], ['shadow', 'soft shadow'],
    ['特写', 'close-up'], ['gros plan', 'close-up'], ['nahaufnahme', 'close-up'], ['close-up', 'close-up'],
    ['一朵', 'one single bloom'], ['una flor', 'one single bloom'], ['une fleur', 'one single bloom'],
    ['eine blume', 'one single bloom'], ['一支', 'one single stem'],
    ['干净', 'clean minimal'], ['clean', 'clean minimal'],
  ];

  function wishToEnglish(text) {
    const raw = String(text || '').trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    const hits = [];
    for (const [needle, en] of WISH_GLOSSARY) {
      if (hits.includes(en)) continue;
      const match = /^[\x00-\x7f]+$/.test(needle)
        ? new RegExp(`(^|[^a-z])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(lower)
        : lower.includes(needle);
      if (match) hits.push(en);
    }
    return hits.join(', ');
  }

  /** `choice` fields are DOM values; `flower` may be in any language. */
  function planPrompt(choice) {
    const flower = choice.flower || 'one single flower';
    const style = STYLE_EN[choice.style] || STYLE_EN.minimal;
    const comp = COMPOSITION_EN[choice.composition] || COMPOSITION_EN.center;
    const backdrop = BACKDROP_EN[choice.background] || BACKDROP_EN.cream;
    const wish = wishToEnglish(choice.wish || '');
    return [flower, 'one single bloom, rich petal detail', style, comp, backdrop, wish].filter(Boolean).join(', ');
  }

  function planNegative(choice) {
    const base = choice.singleFlower === false
      ? BASE_NEGATIVE.replace('two flowers, ', '')
      : BASE_NEGATIVE;
    const custom = wishToEnglish(choice.negative || '');
    return custom ? `${custom}, ${base}` : base;
  }

  window.HuajiPrompt = { planPrompt, planNegative, wishToEnglish, STYLE_EN, COMPOSITION_EN, BACKDROP_EN };
})();
