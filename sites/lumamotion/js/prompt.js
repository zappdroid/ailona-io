// The prompt box: turns a typed request (English or Spanish) into timeline edits.
// parse() only reads the text and returns steps {do, ...}; app.js runs them. No AI service is involved.
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, half: .5, medio: .5, media: .5 };
const N = '(\\d+(?::\\d{1,2}){1,2}(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)', U = '\\s*(?:(m(?:in(?:ute|uto)?s?)?)\\b(?:\\s*(?:and|y)?\\s*(\\d+(?:\\.\\d+)?)\\s*s(?:ec(?:ond|undo)?s?)?\\b)?|s(?:ec(?:ond|egundo|undo|s)?s?|egundos?|egs?)?\\b)?', T = N + U;
const secs = (n, min, extra) => { const v = n.includes(':') ? n.split(':').reduce((a, x) => a * 60 + +x, 0) : +n; return (min ? v * 60 : v) + (+extra || 0); };
const FROM = '(?:from|de|desde|del)?\\s*(?:the\\s+|el\\s+)?(?:second\\s+|segundo\\s+|minute\\s+|minuto\\s+)?', TO = '\\s*(?:to|until|till|through|-|–|a|al|hasta)\\s*(?:the\\s+|el\\s+)?(?:second\\s+|segundo\\s+|minute\\s+|minuto\\s+)?', END = '(?:the\\s+|el\\s+)?(?:end|final|fin)\\b';
const RX = s => new RegExp(s, 'i');
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const REMOVE = /\b(cut|remove|delete|trim|take out|drop|get rid|corta\w*|quita\w*|elimina\w*|borra\w*|recorta\w*|saca\w*)\b/;
const LOOK = [[/black (&|and|n) white|b&w|\bbw\b|blanco (y|&) negro|monochrome|grayscale|greyscale|\bnoir\b/, 'noir'], [/cinema\w*|\bcine\w*|teal|movie look|film look/, 'cinema'], [/golden|dorad\w+|sunset|atardecer/, 'golden'], [/vintage|retro|faded|antigu\w+/, 'film'], [/vivid|vibrant\w*|viv[oa]s?\b|colou?rful|punchy|colorido/, 'vivid'], [/\bdusk\b|moody/, 'dusk'], [/bleach/, 'bleach'], [/nordic|nordico/, 'cold']];
const LANGS = { english: 'en', ingles: 'en', spanish: 'es', espanol: 'es', arabic: 'ar', arabe: 'ar', french: 'fr', frances: 'fr', hindi: 'hi', portuguese: 'pt', portugues: 'pt', russian: 'ru', ruso: 'ru', german: 'de', aleman: 'de', italian: 'it', italiano: 'it', turkish: 'tr', turco: 'tr', chinese: 'zh', chino: 'zh' };
const COLOURS = { white: '#ffffff', blanc: '#ffffff', yellow: '#ffe14d', amarill: '#ffe14d', red: '#ff4d4d', roj: '#ff4d4d', green: '#5fe08a', verde: '#5fe08a', blue: '#4da3ff', azul: '#4da3ff', black: '#000000', negr: '#000000', orange: '#ff9a4d', naranj: '#ff9a4d', pink: '#ff7ab8', rosa: '#ff7ab8', aqua: '#5ff6ec', turquoise: '#5ff6ec', gold: '#e8c15a' };
const colour = s => Object.entries(COLOURS).find(([k]) => new RegExp('\\b' + k).test(s))?.[1];

function one(s, q) {                                 // one instruction -> one step, or null
  let m; const t = r => (m = s.match(RX(r))) && m, music = /\b(music|song|soundtrack|musica|cancion)\b/.test(s), cap = /\b(captions?|subtitles?|subs|subtitulos?|closed captions)\b/.test(s);
  if (/^(undo|deshaz|deshacer)\b/.test(s)) return { do: 'undo' };
  if (/^(play|reproduc\w*)$/.test(s)) return { do: 'play' };
  if (/\b(export|render|download|exporta\w*|descarga\w*)\b/.test(s)) return { do: 'export' };
  if (/\b(silences?|silent|pauses?|dead air|silencios?|pausas?)\b/.test(s)) return { do: 'silence', hard: /\b(all|every|short|tight|aggressive\w*|tod[oa]s)\b/.test(s) };
  if (/\b(fillers?|ums?|uhs?|muletillas?)\b/.test(s)) return { do: 'fillers' };
  if (cap) {
    if (REMOVE.test(s) || /\b(no|without|hide|sin|oculta\w*)\b/.test(s)) return { do: 'capoff' };
    const st = {}, c = colour(s); if (c) st.color = c; if (/\b(bigger|larger|big|grandes?)\b/.test(s)) st.grow = 1.3; if (/\b(smaller|small|pequen\w+|chic\w+)\b/.test(s)) st.grow = .77; if (/\b(top|arriba)\b/.test(s)) st.y = 14; if (/\b(middle|cent(er|re|ro)|medio)\b/.test(s)) st.y = 50; if (/\b(bottom|abajo)\b/.test(s)) st.y = 82; if (/\b(box|caja|background|fondo)\b/.test(s)) st.bg = 'box';
    const l = Object.keys(LANGS).find(k => new RegExp('\\b' + k + '\\b').test(s)), make = /\b(add|make|create|generate|auto\w*|put|write|transcribe|agrega\w*|anade\w*|pon\w*|crea\w*|genera\w*|haz)\b/.test(s) || !!l;
    return { do: 'captions', style: st, lang: l ? LANGS[l] : '', make: make && !/\b(make|haz)\b.*\b(bigger|smaller|larger|yellow|white|red)\b/.test(s) || !Object.keys(st).length };
  }
  if (/\b(clean|denoise|noise|hiss|limpia\w*|ruido)\b/.test(s)) return { do: 'clean' };
  if (/\bduck\w*\b|\b(music|musica)\b.*\b(under|while|when|cuando|debajo|mientras)\b/.test(s)) return { do: 'duck' };
  // frame
  if (/\b(vertical|portrait|reels?|tik ?toks?|shorts|stories|story|historias?|9[:x]16)\b/.test(s)) return { do: 'frame', r: '9:16' };
  if (/\b(square|cuadrad[oa]|1:1)\b/.test(s)) return { do: 'frame', r: '1:1' }; if (/\b4:5\b/.test(s)) return { do: 'frame', r: '4:5' }; if (/\b(horizontal|landscape|widescreen|youtube|16[:x]9)\b/.test(s)) return { do: 'frame', r: '16:9' };
  // sound
  if (/\b(volume|louder|quieter|softer|mute|silence the|unmute|sound|audio|volumen|silencia\w*|sonido|mas (alto|bajo|fuerte)|sube\w*|baja\w*)\b/.test(s) || (music && /\b(lower|raise|turn (up|down)|\d+ ?%|bajit\w+)\b/.test(s))) {
    const off = /\b(mute|no sound|silencia\w*|sin sonido)\b/.test(s) || (REMOVE.test(s) && /\b(sound|audio|sonido)\b/.test(s)), p = s.match(/(\d+) ?%/), dn = /\b(lower|quieter|softer|down|baja\w*|mas bajo|reduce)\b/.test(s), up = /\b(louder|raise|up|sube\w*|mas (alto|fuerte)|increase|boost)\b/.test(s);
    if (/\bunmute\b/.test(s)) return { do: 'vol', music, set: 1 }; if (off) return { do: 'vol', music, set: 0 }; if (p) return { do: 'vol', music, set: Math.min(4, p[1] / 100) }; if (dn) return { do: 'vol', music, by: .5 }; if (up) return { do: 'vol', music, by: 1.5 };
  }
  // text
  if (/\b(title|text|headline|heading|lower third|credit|titulo|texto|letrero|rotulo|write|escribe)\b/.test(s) && !REMOVE.test(s) || (/§\d+/.test(s) && /\b(add|put|show|say\w*|agrega\w*|anade\w*|pon\w*|muestra\w*)\b/.test(s))) {
    const w = s.match(/§(\d+)/), at = t('(?:\\bat\\b|\\bon\\b|\\ben\\b|\\ba los\\b|\\bstarting at\\b|\\bdesde\\b)\\s*(?:the\\s+|el\\s+)?(?:second\\s+|segundo\\s+)?' + T), a = m && secs(m[1], m[2], m[3]), fo = t('(?:\\bfor\\b|\\bdurante\\b|\\bpor\\b)\\s*' + T), d = m && secs(m[1], m[2], m[3]);
    return { do: 'title', text: w && q[+w[1]], at: at ? a : /\b(end|final)\b/.test(s) ? 'end' : /\b(start|beginning|intro|inicio|principio|comienzo)\b/.test(s) ? 0 : null, dur: fo ? d : null, kind: /lower third|nombre|name tag/.test(s) ? 2 : /price|precio/.test(s) ? 6 : /credit/.test(s) ? 7 : null, y: /\b(top|arriba)\b/.test(s) ? -.36 : /\b(bottom|abajo)\b/.test(s) ? .36 : null, color: colour(s) };
  }
  // transitions and fades
  if (/\b(transitions?|dissolves?|crossfades?|transicion\w*)\b/.test(s)) return REMOVE.test(s) ? { do: 'notrans' } : { do: 'trans', type: /\b(wipe|barrido)\b/.test(s) ? 'wipe' : /\b(slide|desliz\w*)\b/.test(s) ? 'slide' : /\bzoom\b/.test(s) ? 'zoom' : /\b(black|negro)\b/.test(s) ? 'dip' : 'dissolve' };
  if (/\bfades?\b|\bfading\b|\bfundido\b|\bdesvanec\w*/.test(s)) { const i = /\bin\b|\bentrada\b|\binicio\b/.test(s), o = /\bout\b|\bsalida\b|\bfinal\b|\bend\b/.test(s); return { do: 'fade', in: i || !o, out: o || !i, music }; }
  // speed
  if (/\b(speed|faster|slower|slow(ed)?( ?mo\w*| down)?|fast|velocidad|acelera\w*|rapido|lento|ralentiza\w*|camara lenta)\b/.test(s) && !/\bzoom\b/.test(s) || /\b\d+(\.\d+)? ?x\b(?!\d)/.test(s) && !/\bzoom\b/.test(s)) {
    const x = s.match(/(\d+(?:\.\d+)?) ?(?:x\b|times|veces)/), p = s.match(/(\d+) ?%/), slow = /\b(slow\w*|lento|ralentiza\w*|lenta)\b/.test(s); let v = x ? +x[1] : p ? p[1] / 100 : /\b(double|doble|twice)\b/.test(s) ? 2 : /\b(half|mitad)\b/.test(s) || slow ? .5 : /\b(normal|original)\b/.test(s) ? 1 : 1.5; if (slow && v > 1) v = 1 / v; return { do: 'speed', v: Math.min(8, Math.max(.1, v)) };
  }
  // time ranges
  const keep = /\b(keep|only|solo|deja\w*|conserva\w*|mantener|manten)\b/.test(s) && !/\b(don'?t|no)\b/.test(s), rem = REMOVE.test(s);
  if (keep || rem) {
    if (t('(?:first|primer[oa]?s?)\\s+' + T)) { const v = secs(m[1], m[2], m[3]); return { do: keep ? 'keep' : 'range', a: 0, b: v }; }
    if (t('(?:last|final|ultim[oa]s?)\\s+' + T)) { const v = secs(m[1], m[2], m[3]); return { do: keep ? 'keep' : 'range', a: -v, b: 'end' }; }
    if (t(T + '\\s+(?:primer[oa]s|iniciales)')) return { do: keep ? 'keep' : 'range', a: 0, b: secs(m[1], m[2], m[3]) };
    if (t(FROM + T + TO + T)) { const a = secs(m[1], m[2], m[3]), b = secs(m[4], m[5], m[6]); return b > a ? { do: keep ? 'keep' : 'range', a, b } : null; }
    if (t(FROM + T + TO + END) || t('(?:everything|all|todo)\\s*(?:after|despues de)\\s*' + FROM + T) || (/\bafter\b|\bdespues\b/.test(s) && t(T))) return { do: keep ? 'keep' : 'range', a: secs(m[1], m[2], m[3]), b: 'end' };
    if (/\b(before|antes)\b/.test(s) && t(T)) return { do: keep ? 'keep' : 'range', a: 0, b: secs(m[1], m[2], m[3]) };
    if (/\b(down )?(to|a)\b/.test(s) && t('\\b(?:to|a)\\s+' + T)) return { do: 'keep', a: 0, b: secs(m[1], m[2], m[3]) };
    if (/\b(at|in|en)\b/.test(s) && t(T)) return { do: 'split', t: secs(m[1], m[2], m[3]) };
    if (/\b(this|selected|clip|este|seleccionad\w+)\b/.test(s)) return { do: 'delclip' };
  }
  if (/\b(shorten|make it|length|acorta\w*|que dure)\b/.test(s) && t('(?:to|a|be|dure|it)?\\s*' + T) && /\b(s|sec\w*|min\w*|seg\w*)\b|\d:\d|\d ?s\b/.test(s)) return { do: 'keep', a: 0, b: secs(m[1], m[2], m[3]) };
  if (/\b(split|divide\w*|separa\w*|parte)\b/.test(s)) return { do: 'split', t: t(T) ? secs(m[1], m[2], m[3]) : null };
  if (/\b(add|put|pon\w*|agrega\w*|anade\w*|import)\b/.test(s) && (music || /\b(clips?|videos?|photos?|images?|fotos?|files?)\b/.test(s))) return { do: 'import' };
  // picture
  if (/\bzoom\b|\bacerca\w*/.test(s)) return { do: 'zoom', out: /\bout\b|\baleja\w*/.test(s) };
  if (/\b(flip|mirror|espejo|voltea\w*)\b/.test(s)) return { do: 'flip' };
  if (/\brotat\w*|\bgira\w*|\brota\w*/.test(s)) { const d = s.match(/(-?\d+)/), left = /\b(left|izquierda|counter\w*)\b/.test(s); return { do: 'rotate', v: (d ? +d[1] : 90) * (left ? -1 : 1) }; }
  if (/\b(green screen|chroma|pantalla verde|fondo verde)\b/.test(s)) return { do: 'key' };
  if (/\b(reset|original|normal)\b.*\bcolou?r|\b(no|remove) (filter|look|effects?)\b/.test(s)) return { do: 'nolook' };
  for (const [r, k] of LOOK) if (r.test(s)) return { do: 'look', k };
  const c = {}, amt = /\b(a bit|slightly|little|un poco|algo)\b/.test(s) ? .5 : /\b(much|very|lot|mucho|muy)\b/.test(s) ? 1.8 : 1, less = /\b(less|reduce|lower|menos)\b/.test(s) ? -1 : 1;
  if (/\bbright\w*|\blighter\b|\bbrillo\b|\bmas (luz|clar\w+|brillante)|\baclara\w*/.test(s)) c.exposure = 18 * amt * less; if (/\bdark\w*|\boscur\w*/.test(s)) c.exposure = -18 * amt * less; if (/\bcontrast\w*/.test(s)) c.contrast = 20 * amt * less; if (/\bwarm\w*|\bcalid\w*/.test(s)) c.temp = 26 * amt * less; if (/\b(cool|cold|cooler|colder|fri[oa]s?)\b/.test(s)) c.temp = -26 * amt * less; if (/\bsaturat\w*|\bsaturac\w*/.test(s)) c.sat = 24 * amt * (/\bdesat/.test(s) ? -1 : less); if (/\bshadows?\b|\bsombras?\b/.test(s)) c.shadows = 30 * amt * less;
  return Object.keys(c).length ? { do: 'color', c } : null;
}

export function parse(raw) {
  const q = [], sub = new RegExp(`\\b(${Object.keys(WORDS).join('|')})(?=\\s+(?:s\\b|sec|seg|min))`, 'g');
  let s = raw.replace(/"([^"]+)"|“([^”]+)”|«([^»]+)»|(?:^|(?<=\s))'([^']+)'(?=\s|$|[.,;])/g, (_, a, b, c, d) => ` §${q.push(a || b || c || d) - 1} `);
  // "add a title saying X" without quotes
  if (!q.length) s = s.replace(/\b((?:title|text|título|titulo|texto|lower third)\s+(?:that says|saying|que diga|que dice|:))\s*(.+?)(?=\s+(?:at|for|durante|en el segundo)\s+\d|[,;.]\s|[,;.]?$|\s+(?:and|then|y|luego)\s+(?:add|cut|remove|make|corta|quita|agrega|pon|haz)\b)/i, (_, a, b) => `${a} §${q.push(b.trim()) - 1} `);
  s = plain(s).toLowerCase().replace(sub, w => WORDS[w]).replace(/\bbetween\s+(.+?)\s+and\s+/g, 'from $1 to ').replace(/\bentre\s+(?:los\s+|el\s+)?(.+?)\s+y\s+(?:los\s+|el\s+)?(?=\d)/g, 'from $1 to ').replace(/black and white/g, 'b&w').replace(/blanco y negro/g, 'b&w').replace(/\bfade in and (?:fade )?out\b/g, 'fade').replace(/(\d+\s*(?:m|min\w*))\s+(?:and|y)\s+(\d+\s*s\w*)/g, '$1 $2').replace(/\b(?:with|con)\s+(?=(?:(?:an?|un|una|smooth|slow|nice|auto\w*)\s+)*(?:fade|transition|dissolve|captions?|subtitles?|subtitulos?|fundido|transicion))/g, ', add ').replace(/\s+/g, ' ').trim();
  const bits = s.split(/\s*(?:[;\n]|,(?!\d)|\.(?=\s|$)|\b(?:and then|y luego|y despues|then|luego|despues(?! de)|and|y|also|tambien|plus)\b)\s*/).map(x => x.trim()).filter(x => x && !/^(please|por favor|thanks|gracias|also)$/.test(x)), steps = [], miss = [];
  let verb = '';
  for (const b of bits) {
    let x = one(b, q); if (!x && verb) x = one(verb + ' ' + b, q); if (!x && steps.at(-1)?.do === 'captions') x = one('captions ' + b, q);
    const v = b.match(REMOVE) || b.match(/\b(keep|deja|make|add|agrega|pon)\b/); if (v) verb = v[0];
    if (x) steps.push(x); else miss.push(b.replace(/§(\d+)/g, (_, i) => `"${q[i]}"`));
  }
  return { steps, miss };
}
